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

/**
 * PKG-028 — Invoice Management Module.
 *
 * Invoice numbering uses the workshop_invoice_counters table + RPC
 * (migration 028) — an atomic UPDATE...RETURNING, never MAX(invoice_number)+1
 * (the locked spec calls out MAX+1 by name as unsafe under concurrency).
 * That RPC touches a table with zero client RLS policies, so this one step
 * goes through an admin-privileged client; everything else in this service
 * uses the normal RLS-scoped repos, same as every other module.
 *
 * The admin client is constructor-injected (defaulting to the real
 * getAdminClient() via the controller) rather than imported and called
 * internally — this keeps the elevated-privilege boundary explicit at the
 * call site and makes the service testable against a fake client without
 * fighting ES module export immutability.
 */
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

  /**
   * Generates an invoice from an in_progress job card: snapshots its
   * items into invoice_line_items (immutable copy — see migration 008's
   * comment on why this isn't just a reference back to job_card_items),
   * then transitions the job card to 'invoiced'. This is the ONLY code
   * path allowed to make that specific transition — the job-card route
   * layer's state machine (job-card.service.ts) intentionally does not
   * allow a client to PATCH status directly to 'invoiced'.
   */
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
    // never build a PDF from a failed read: it would silently come out with no line items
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
    
    /** Returns a fresh 1hr signed URL for the invoice PDF, regenerating the
    * PDF first if it was never successfully created (see generateFromJobCard —
    * PDF generation is best-effort at creation time). */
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
      
      /**
      * Marking an invoice PAID must NEVER be gated by subscriptionGuard,
      * under any subscription status — this is the one write path that's
      * always available, even to a read_only workshop. Enforced by NOT
      * attaching subscriptionGuard to this route (invoice.routes.ts), not by
      * anything in this method — flagging it here too since it's easy to
      * "fix" by someone who didn't read the routes file.
      */
      async markPaid(workshopId: string, invoiceId: string) {
      const invoice = await this.repos.invoices.findByIdOrThrow(invoiceId, workshopId, 'Invoice');
      if (invoice.paymentStatus === 'PAID') {
      // Idempotent — but still let the job card follow the invoice: if an earlier call marked the
      // invoice PAID and then failed before updating the job card, this retry repairs it. (The app
      // derives pending dues from job cards, so a stale job card would show a paid bill as unpaid.)
      await this.repos.jobCards.update(invoice.jobCardId, workshopId, { status: 'paid' });
      return invoice;
      }
      const updated = await this.repos.invoices.markPaid(invoiceId, workshopId);
      await this.repos.jobCards.update(invoice.jobCardId, workshopId, { status: 'paid' });
      captureEvent(workshopId, 'invoice_paid', { invoiceId });
      return updated;
      }
      
      /**
      * "WhatsApp invoice delivery" is explicitly on the locked list of actions
      * blocked for a read_only workshop — subscriptionGuard is attached at
      * the route layer (invoice.routes.ts), not checked here.
      */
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
