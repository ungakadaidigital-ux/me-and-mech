import type { SupabaseClient } from '@supabase/supabase-js';
import type { Repositories } from '../../db/repository-factory';
import { getAdminClient } from '../../db/admin-client';
import { ValidationError, AppError } from '../../lib/errors';
import { ErrorCode } from '@me-and-mech/shared';
import { WATI_TEMPLATES } from '../../config/wati-templates';
import type { NotificationService } from '../notification/notification.service';
import { generateInvoicePdf } from '../pdf/invoice-pdf';
import { uploadInvoicePdf, getSignedInvoicePdfUrl } from '../pdf/pdf-storage';
import { logger } from '../../lib/logger';
import { captureEvent } from '../../lib/posthog';
import { checkInvoiceWhatsAppLimits, normaliseIndianMobile } from './invoice-whatsapp-limits';

export class InvoiceService {
  private readonly adminClient: SupabaseClient;

  constructor(
    private readonly repos: Repositories,
    adminClient?: SupabaseClient,
  ) {
    this.adminClient = adminClient ?? getAdminClient();
  }

  async getById(workshopId: string, id: string) {
    return this.repos.invoices.findByIdOrThrow(id, workshopId, 'Invoice');
  }

  async generateFromJobCard(workshopId: string, jobCardId: string) {
    const jobCard = await this.repos.jobCards.findByIdOrThrow(jobCardId, workshopId, 'Job card');
    if (jobCard.status !== 'in_progress') {
      throw new ValidationError(
        `Cannot generate an invoice from a job card in status "${jobCard.status}" — it must be "in_progress"`,
      );
    }
    const existingInvoice = await this.repos.invoices.findByJobCard(jobCardId);
    if (existingInvoice) {
      throw new ValidationError('An invoice already exists for this job card', { invoiceId: existingInvoice.id });
    }
    const items = await this.repos.jobCards.findItems(jobCardId);
    if (items.length === 0) {
      throw new ValidationError('Cannot generate an invoice for a job card with no items');
    }
    // Friendly early check; the database function (migration 038) enforces the same rule as the backstop.
    const totalPaise = items.reduce((sum, item) => sum + Math.round(Number(item.quantity) * Number(item.rate) * 100), 0);
    if (!(totalPaise > 0)) {
      throw new ValidationError('Cannot generate an invoice with a total of ₹0 or less');
    }
    // Atomic: number + invoice + line items + job card status in ONE DB transaction (migration 034).
    const { data: invoiceId, error: rpcError } = await this.adminClient.rpc('generate_invoice_from_job_card', {
      p_workshop_id: workshopId,
      p_job_card_id: jobCardId,
    });
    if (rpcError) {
      const msg = rpcError.message ?? '';
      if (msg.includes('INVOICE_EXISTS')) {
        throw new ValidationError('An invoice already exists for this job card', { invoiceId: rpcError.details });
      }
      if (msg.includes('JOB_CARD_BAD_STATUS')) {
        throw new ValidationError(
          `Cannot generate an invoice from a job card in status "${rpcError.details}" — it must be "in_progress"`,
        );
      }
      if (msg.includes('NO_ITEMS')) {
        throw new ValidationError('Cannot generate an invoice for a job card with no items');
      }
      if (msg.includes('ZERO_TOTAL')) {
        throw new ValidationError('Cannot generate an invoice with a total of ₹0 or less');
      }
      logger.error({ err: msg, jobCardId }, 'Atomic invoice creation failed');
      throw new AppError(ErrorCode.INTERNAL, 'Invoice could not be created — please try again', 500);
    }
    const invoice = await this.repos.invoices.findByIdOrThrow(invoiceId as string, workshopId, 'Invoice');
    try {
      await this.generateAndStorePdf(workshopId, invoice.id);
    } catch (err) {
      logger.error({ err: (err as Error).message, invoiceId: invoice.id }, 'Invoice PDF generation failed (non-fatal, invoice still created)');
    }
    captureEvent(workshopId, 'invoice_generated', { invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber });
    return invoice;
  }

  private async generateAndStorePdf(workshopId: string, invoiceId: string): Promise<string> {
    const invoice = await this.repos.invoices.findByIdOrThrow(invoiceId, workshopId, 'Invoice');
    const jobCard = await this.repos.jobCards.findByIdOrThrow(invoice.jobCardId, workshopId, 'Job card');
    const workshop = await this.repos.workshops.findByIdOrThrow(workshopId);
    const customer = await this.repos.customers.findById(jobCard.customerId, workshopId);
    const vehicle = await this.repos.vehicles.findById(jobCard.vehicleId, workshopId);
    const lineItems = await this.adminClient.from('invoice_line_items').select('*').eq('invoice_id', invoice.id);
    if (lineItems.error) {
      throw new AppError(ErrorCode.INTERNAL, `Invoice line items could not be read: ${lineItems.error.message}`, 500);
    }
    const pdfBuffer = await generateInvoicePdf({
      workshop,
      invoice,
      lineItems: (lineItems.data ?? []) as any,
      customerName: customer?.name ?? '',
      customerPhone: customer?.phone ?? '',
      vehicleNumber: vehicle?.vehicleNumber ?? '',
    });
    const storagePath = await uploadInvoicePdf(workshopId, invoice.id, pdfBuffer);
    await this.repos.invoices.update(invoice.id, workshopId, { pdf_url: storagePath });
    return storagePath;
  }

  async getPdfUrl(workshopId: string, invoiceId: string): Promise<string> {
    const invoice = await this.repos.invoices.findByIdOrThrow(invoiceId, workshopId, 'Invoice');
    let storagePath = invoice.pdfUrl;
    if (!storagePath) {
      try {
        storagePath = await this.generateAndStorePdf(workshopId, invoiceId);
      } catch (err) {
        logger.error({ err: (err as Error).message, invoiceId }, 'Invoice PDF regeneration failed');
        throw new AppError(ErrorCode.INTERNAL, 'Invoice PDF could not be generated right now — please try again', 503);
      }
    }
    return getSignedInvoicePdfUrl(storagePath);
  }

  async markPaid(workshopId: string, invoiceId: string) {
    const invoice = await this.repos.invoices.findByIdOrThrow(invoiceId, workshopId, 'Invoice');
    if (invoice.paymentStatus === 'PAID') {
      await this.repos.jobCards.update(invoice.jobCardId, workshopId, { status: 'paid' });
      return invoice;
    }
    const updated = await this.repos.invoices.markPaid(invoiceId, workshopId);
    await this.repos.jobCards.update(invoice.jobCardId, workshopId, { status: 'paid' });
    captureEvent(workshopId, 'invoice_paid', { invoiceId });
    return updated;
  }

  async sendWhatsApp(workshopId: string, invoiceId: string, notificationService: NotificationService) {
    const invoice = await this.repos.invoices.findByIdOrThrow(invoiceId, workshopId, 'Invoice');
    const jobCard = await this.repos.jobCards.findByIdOrThrow(invoice.jobCardId, workshopId, 'Job card');
    const customer = await this.repos.customers.findById(jobCard.customerId, workshopId);
    const phone = normaliseIndianMobile(customer?.phone);
    if (!phone) {
      throw new ValidationError('Customer has no valid mobile number — update the customer record and try again');
    }
    const workshop = await this.repos.workshops.findByIdOrThrow(workshopId);

    // amount = sum of line items, computed server-side (invoices has no total column)
    const lineItems = await this.adminClient.from('invoice_line_items').select('amount').eq('invoice_id', invoice.id);
    if (lineItems.error) {
      throw new AppError(ErrorCode.INTERNAL, `Invoice line items could not be read: ${lineItems.error.message}`, 500);
    }
    const total = (lineItems.data ?? []).reduce((sum, r) => sum + Number((r as { amount: unknown }).amount ?? 0), 0);
    const amount = Number.isInteger(total) ? String(total) : total.toFixed(2);

    const limitReason = await checkInvoiceWhatsAppLimits(this.adminClient, { workshopId, invoiceId: invoice.id, phone });
    if (limitReason) {
      logger.warn({ workshopId, invoiceId: invoice.id, limitReason }, 'Invoice WhatsApp send blocked by limit');
      return { sent: false, reason: limitReason };
    }

    const result = await notificationService.queueWhatsApp({
      workshopId,
      phone,
      templateId: WATI_TEMPLATES.INVOICE_DELIVERY,
      variables: [
        { key: 'shop_name', value: workshop.shopName },
        { key: 'invoice_number', value: invoice.invoiceNumber },
        { key: 'amount', value: amount },
      ],
      metadata: { invoice_id: invoice.id },
      skipSameDayDedup: true,
    });
    if (result.sent) {
      await this.repos.invoices.update(invoiceId, workshopId, { whatsapp_sent: true, sent_at: new Date().toISOString() });
    }
    return result;
  }
}
