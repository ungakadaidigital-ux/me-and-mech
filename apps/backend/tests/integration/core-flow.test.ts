import { describe, it, expect, beforeEach, vi } from 'vitest';
import { FakeSupabaseClient } from '../fakes/fake-supabase-client';
import { createRepositories } from '../../src/db/repository-factory';
import { CustomerService } from '../../src/modules/customer/customer.service';
import { VehicleService } from '../../src/modules/vehicle/vehicle.service';
import { JobCardService } from '../../src/modules/job-card/job-card.service';
import { InvoiceService } from '../../src/modules/invoice/invoice.service';

vi.mock('../../src/modules/pdf/pdf-storage', () => ({
  uploadInvoicePdf: vi.fn(async () => 'test.pdf'),
  getSignedInvoicePdfUrl: vi.fn(async () => 'https://example.com/test.pdf'),
}));

/**
 * PKG-029 — Core Module Integration Tests.
 * Exercises the complete operational flow against the fake in-memory
 * client (see fake-supabase-client.ts for what this does and does not
 * verify). InvoiceService reaches for the real admin client internally for
 * the invoice-numbering / atomic RPC — we substitute a fake admin client via
 * setupFakeAdmin so migration 028 & 034 flows work against fake storage.
 */

const WORKSHOP_ID = 'workshop-1';

function setupFakeAdmin(
  fakeDb: FakeSupabaseClient,
  repos: ReturnType<typeof createRepositories>,
) {
  // Mirrors migration 028's next_invoice_number function.
  const counters = new Map<string, number>();
  fakeDb.registerRpc('next_invoice_number', (args) => {
    const key = `${args.p_workshop_id}:${args.p_year}`;
    const next = (counters.get(key) ?? 0) + 1;
    counters.set(key, next);
    return `${args.p_prefix}-${args.p_year}-${String(next).padStart(3, '0')}`;
  });

  // Mirrors migration 034/038's generate_invoice_from_job_card RPC for fake DB tests.
  fakeDb.registerRpc('generate_invoice_from_job_card', async (args) => {
    const workshopId = args.p_workshop_id as string;
    const jobCardId = args.p_job_card_id as string;

    const jobCard = await repos.jobCards.findByIdOrThrow(jobCardId, workshopId, 'Job card');
    if (jobCard.status !== 'in_progress') {
      throw new Error('JOB_CARD_BAD_STATUS');
    }

    const existingInvoice = await repos.invoices.findByJobCard(jobCardId);
    if (existingInvoice) {
      throw new Error('INVOICE_EXISTS');
    }

    const items = await repos.jobCards.findItems(jobCardId);
    if (items.length === 0) {
      throw new Error('NO_ITEMS');
    }

    const totalPaise = items.reduce((sum, item) => sum + Math.round(Number(item.quantity) * Number(item.rate) * 100), 0);
    if (totalPaise <= 0) {
      throw new Error('ZERO_TOTAL');
    }

    const workshop = await repos.workshops.findByIdOrThrow(workshopId);
    const year = new Date().getFullYear();
    const key = `${workshopId}:${year}`;
    const next = (counters.get(key) ?? 0) + 1;
    counters.set(key, next);
    const invoiceNumber = `${workshop.invoicePrefix}-${year}-${String(next).padStart(3, '0')}`;

    const invoice = await repos.invoices.create({
      workshop_id: workshopId,
      job_card_id: jobCardId,
      invoice_number: invoiceNumber,
      payment_status: 'PENDING',
    });

    for (const item of items) {
      await repos.invoices.addLineItem({
        invoice_id: invoice.id,
        description: item.description,
        quantity: item.quantity,
        rate: item.rate,
      });
    }

    await repos.jobCards.update(jobCardId, workshopId, { status: 'invoiced' });
    return invoice.id;
  });
}

describe('Core module integration — full service flow', () => {
  let db: FakeSupabaseClient;
  let repos: ReturnType<typeof createRepositories>;
  let customerService: CustomerService;
  let vehicleService: VehicleService;
  let jobCardService: JobCardService;
  let invoiceService: InvoiceService;

  beforeEach(() => {
    db = new FakeSupabaseClient();
    repos = createRepositories(db as any);
    setupFakeAdmin(db, repos);

    db.seed('workshops', [
      {
        id: WORKSHOP_ID,
        phone: '+919840012345',
        shop_name: 'Test Workshop',
        owner_name: 'Test Owner',
        city: 'Coimbatore',
        invoice_prefix: 'TW',
        subscription_status: 'trial',
      },
    ]);

    customerService = new CustomerService(repos);
    vehicleService = new VehicleService(repos);
    jobCardService = new JobCardService(repos);
    invoiceService = new InvoiceService(repos, db as any); // fake admin client injected directly
  });

  it('runs the complete flow: customer → vehicle → job card → invoice → payment', async () => {
    const customer = await customerService.create(WORKSHOP_ID, {
      name: 'ராஜேஷ்',
      phone: '9000000001',
    });
    expect(customer.phone).toBe('+919000000001');

    await expect(customerService.create(WORKSHOP_ID, { name: 'Someone Else', phone: '9000000001' })).rejects.toMatchObject({
      statusCode: 409,
    });

    const vehicle = await vehicleService.create(WORKSHOP_ID, {
      customer_id: customer.id,
      vehicle_number: 'tn 37 ab 1234',
      make: 'Hero',
      model: 'Splendor',
    });
    expect(vehicle.vehicleNumber).toBe('TN37AB1234');

    const jobCard = await jobCardService.create(WORKSHOP_ID, {
      customer_id: customer.id,
      vehicle_id: vehicle.id,
      job_type: 'general_service',
      items: [{ item_type: 'labour', description: 'Engine oil change', quantity: 1, rate: '500' }],
    });
    expect(jobCard.status).toBe('draft');
    expect(jobCard.items).toHaveLength(1);

    const inProgress = await jobCardService.updateStatus(WORKSHOP_ID, jobCard.id, 'in_progress');
    expect(inProgress.status).toBe('in_progress');

    await expect(jobCardService.updateStatus(WORKSHOP_ID, jobCard.id, 'draft' as any)).rejects.toMatchObject({
      statusCode: 400,
    });

    await jobCardService.addItem(WORKSHOP_ID, jobCard.id, {
      item_type: 'part',
      description: 'Brake pad',
      quantity: 2,
      rate: '250',
    });

    const invoice = await invoiceService.generateFromJobCard(WORKSHOP_ID, jobCard.id);
    expect(invoice.invoiceNumber).toMatch(/^TW-\d{4}-\d{3}$/);
    expect(invoice.paymentStatus).toBe('PENDING');

    const jobCardAfterInvoice = await jobCardService.getById(WORKSHOP_ID, jobCard.id);
    expect(jobCardAfterInvoice.status).toBe('invoiced');

    await expect(invoiceService.generateFromJobCard(WORKSHOP_ID, jobCard.id)).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      jobCardService.addItem(WORKSHOP_ID, jobCard.id, { item_type: 'part', description: 'Late add', quantity: 1, rate: '10' }),
    ).rejects.toMatchObject({ statusCode: 400 });

    const paidInvoice = await invoiceService.markPaid(WORKSHOP_ID, invoice.id);
    expect(paidInvoice.paymentStatus).toBe('PAID');

    const jobCardAfterPayment = await jobCardService.getById(WORKSHOP_ID, jobCard.id);
    expect(jobCardAfterPayment.status).toBe('paid');

    const paidAgain = await invoiceService.markPaid(WORKSHOP_ID, invoice.id);
    expect(paidAgain.paymentStatus).toBe('PAID');
  });

  it('rejects invoice generation for a job card still in draft', async () => {
    const customer = await customerService.create(WORKSHOP_ID, { name: 'Test', phone: '9000000002' });
    const vehicle = await vehicleService.create(WORKSHOP_ID, { customer_id: customer.id, vehicle_number: 'TN37CD5678' });
    const jobCard = await jobCardService.create(WORKSHOP_ID, {
      customer_id: customer.id,
      vehicle_id: vehicle.id,
      job_type: 'general_service',
      items: [{ item_type: 'labour', description: 'Test', quantity: 1, rate: '100' }],
    });

    await expect(invoiceService.generateFromJobCard(WORKSHOP_ID, jobCard.id)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('rejects invoice generation for a job card with no items', async () => {
    const customer = await customerService.create(WORKSHOP_ID, { name: 'Test', phone: '9000000003' });
    const vehicle = await vehicleService.create(WORKSHOP_ID, { customer_id: customer.id, vehicle_number: 'TN37EF9012' });
    const jobCard = await jobCardService.create(WORKSHOP_ID, {
      customer_id: customer.id,
      vehicle_id: vehicle.id,
      job_type: 'general_service',
    });
    await jobCardService.updateStatus(WORKSHOP_ID, jobCard.id, 'in_progress');

    await expect(invoiceService.generateFromJobCard(WORKSHOP_ID, jobCard.id)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('rejects invoice generation when the items total ₹0', async () => {
    const customer = await customerService.create(WORKSHOP_ID, { name: 'Test', phone: '9000000005' });
    const vehicle = await vehicleService.create(WORKSHOP_ID, { customer_id: customer.id, vehicle_number: 'TN37GH3456' });
    const jobCard = await jobCardService.create(WORKSHOP_ID, {
      customer_id: customer.id,
      vehicle_id: vehicle.id,
      job_type: 'general_service',
      items: [{ item_type: 'labour', description: 'Free check', quantity: 1, rate: '0' }],
    });
    await jobCardService.updateStatus(WORKSHOP_ID, jobCard.id, 'in_progress');

    await expect(invoiceService.generateFromJobCard(WORKSHOP_ID, jobCard.id)).rejects.toMatchObject({ statusCode: 400 });
    const after = await jobCardService.getById(WORKSHOP_ID, jobCard.id);
    expect(after.status).toBe('in_progress'); // nothing was invoiced
  });

  it('job card create is idempotent for the same client_request_id', async () => {
    const customer = await customerService.create(WORKSHOP_ID, { name: 'Test', phone: '9000000006' });
    const vehicle = await vehicleService.create(WORKSHOP_ID, { customer_id: customer.id, vehicle_number: 'TN37JK7890' });
    const requestId = '11111111-1111-4111-8111-111111111111';
    const input = {
      customer_id: customer.id,
      vehicle_id: vehicle.id,
      job_type: 'general_service',
      client_request_id: requestId,
      items: [{ item_type: 'labour' as const, description: 'Oil change', quantity: 1, rate: '350' }],
    };

    const first = await jobCardService.create(WORKSHOP_ID, input);
    const second = await jobCardService.create(WORKSHOP_ID, input); // retry / offline replay

    expect(second.id).toBe(first.id);
    expect(second.items).toHaveLength(1); // items were not added twice
    const all = await repos.jobCards.findMany(WORKSHOP_ID, { page: 1, limit: 50 });
    expect(all.items).toHaveLength(1);
  });

  it('a different client_request_id creates a different job card', async () => {
    const customer = await customerService.create(WORKSHOP_ID, { name: 'Test', phone: '9000000007' });
    const vehicle = await vehicleService.create(WORKSHOP_ID, { customer_id: customer.id, vehicle_number: 'TN37LM1357' });
    const base = { customer_id: customer.id, vehicle_id: vehicle.id, job_type: 'general_service' };

    const a = await jobCardService.create(WORKSHOP_ID, { ...base, client_request_id: '22222222-2222-4222-8222-222222222222' });
    const b = await jobCardService.create(WORKSHOP_ID, { ...base, client_request_id: '33333333-3333-4333-8333-333333333333' });

    expect(a.id).not.toBe(b.id);
  });

  it('invoice numbers increment sequentially per workshop, never collide', async () => {
    const customer = await customerService.create(WORKSHOP_ID, { name: 'Test', phone: '9000000004' });
    const invoiceNumbers: string[] = [];

    for (let i = 0; i < 3; i++) {
      const vehicle = await vehicleService.create(WORKSHOP_ID, {
        customer_id: customer.id,
        vehicle_number: `TN37ZZ000${i}`,
      });
      const jobCard = await jobCardService.create(WORKSHOP_ID, {
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        job_type: 'general_service',
        items: [{ item_type: 'labour', description: 'Test', quantity: 1, rate: '100' }],
      });
      await jobCardService.updateStatus(WORKSHOP_ID, jobCard.id, 'in_progress');
      const invoice = await invoiceService.generateFromJobCard(WORKSHOP_ID, jobCard.id);
      invoiceNumbers.push(invoice.invoiceNumber);
    }

    expect(invoiceNumbers).toEqual([
      expect.stringMatching(/-001$/),
      expect.stringMatching(/-002$/),
      expect.stringMatching(/-003$/),
    ]);
    expect(new Set(invoiceNumbers).size).toBe(3);
  });
});
