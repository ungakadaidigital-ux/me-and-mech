import type { Repositories } from '../../db/repository-factory';
import type { JobCardStatus } from '@me-and-mech/shared';
import { ValidationError, NotFoundError } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { formatPaise } from '../reports/money-summary';
import type { CreateJobCardInput, AddJobCardItemInput } from './job-card.validation';

/**
 * PKG-027 — Job Card Management Module.
 *
 * Status state machine (matches the locked job_card_status enum from
 * migration 005: draft → in_progress → invoiced → paid). This route layer
 * only ever allows a DIRECT transition into 'in_progress' from 'draft' —
 * 'invoiced' and 'paid' are side effects of the invoice module (PKG-028),
 * never something this endpoint sets directly. That keeps "an invoice
 * exists for this job" and "job_cards.status = invoiced" from being able
 * to drift out of sync via two different write paths.
 */
const ALLOWED_TRANSITIONS: Record<JobCardStatus, JobCardStatus[]> = {
  draft: ['in_progress'],
  in_progress: [], // forward movement from here only happens via invoice generation
  invoiced: [],
  paid: [],
};

export class JobCardService {
  constructor(private readonly repos: Repositories) {}

  /**
   * Each row also carries customerName, vehicleNumber and totalAmount (string, e.g. "850.00") so list
   * screens can show who/which vehicle/how much. Additive fields only. A failed lookup must never break
   * the list itself: the affected fields are then null.
   */
  async list(workshopId: string, page: number, limit: number) {
    const result = await this.repos.jobCards.findMany(workshopId, { page, limit, orderBy: { column: 'created_at', ascending: false } });

    let labels: Awaited<ReturnType<typeof this.repos.jobCards.findDisplayLabels>> | null = null;
    try {
      labels = await this.repos.jobCards.findDisplayLabels(
        workshopId,
        result.items.map((j) => j.customerId),
        result.items.map((j) => j.vehicleId),
      );
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'Job card list label lookup failed');
    }

    let totals: Map<string, number> | null = null;
    try {
      totals = await this.repos.jobCards.findTotals(result.items.map((j) => j.id));
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'Job card list totals lookup failed');
    }

    return {
      ...result,
      items: result.items.map((j) => ({
        ...j,
        customerName: labels?.customerNames.get(j.customerId) ?? null,
        vehicleNumber: labels?.vehicleNumbers.get(j.vehicleId) ?? null,
        totalAmount: totals ? formatPaise(totals.get(j.id) ?? 0) : null,
      })),
    };
  }

  async getById(workshopId: string, id: string) {
    const jobCard = await this.repos.jobCards.findByIdOrThrow(id, workshopId, 'Job card');
    const items = await this.repos.jobCards.findItems(id);

    // Pointer for the app's "view invoice" button (an invoice is 1:1 with its job card). Best-effort:
    // a failed lookup must never stop the job card itself from loading.
    let invoiceId: string | null = null;
    if (jobCard.status === 'invoiced' || jobCard.status === 'paid') {
      try {
        const invoice = await this.repos.invoices.findByJobCard(id);
        invoiceId = invoice?.id ?? null;
      } catch (err) {
        logger.warn({ err: (err as Error).message, jobCardId: id }, 'Invoice lookup for job card failed');
      }
    }

    return { ...jobCard, items, invoiceId };
  }

  /**
   * Idempotent when the client sends client_request_id (migration 038): a retry or offline replay of the
   * same "save" returns the job card that already exists, and never adds its items a second time.
   *
   * Known limit: the job card and its items are separate inserts (not one transaction). If the items
   * fail midway, a retry returns the card as it stands. A single-transaction RPC is the proper fix.
   */
  async create(workshopId: string, input: CreateJobCardInput) {
    const requestId = input.client_request_id;

    if (requestId) {
      const existing = await this.repos.jobCards.findByClientRequestId(workshopId, requestId);
      if (existing) {
        logger.info({ jobCardId: existing.id }, 'Job card create replayed (idempotent)');
        return this.withItems(existing);
      }
    }

    const customer = await this.repos.customers.findById(input.customer_id, workshopId);
    if (!customer) throw new NotFoundError('Customer');

    const vehicle = await this.repos.vehicles.findById(input.vehicle_id, workshopId);
    if (!vehicle) throw new NotFoundError('Vehicle');
    if (vehicle.customerId !== input.customer_id) {
      throw new ValidationError('Vehicle does not belong to the specified customer');
    }

    const { jobCard, created } = await this.repos.jobCards.createIdempotent({
      workshop_id: workshopId,
      customer_id: input.customer_id,
      vehicle_id: input.vehicle_id,
      job_date: input.job_date,
      job_type: input.job_type,
      km: input.km,
      notes: input.notes,
      status: 'draft', // explicit — the state machine depends on this; DB default (migration 005) exists as a backstop, not the source of truth
      ...(requestId ? { client_request_id: requestId } : {}),
    });

    // Lost a race against a parallel request with the same key: that request owns the items.
    if (!created) return this.withItems(jobCard);

    const items = [];
    for (const item of input.items ?? []) {
      items.push(await this.repos.jobCards.addItem({ job_card_id: jobCard.id, ...item }));
    }

    return { ...jobCard, items };
  }

  private async withItems<T extends { id: string }>(jobCard: T) {
    const items = await this.repos.jobCards.findItems(jobCard.id);
    return { ...jobCard, items };
  }

  async updateStatus(workshopId: string, id: string, nextStatus: JobCardStatus) {
    const jobCard = await this.repos.jobCards.findByIdOrThrow(id, workshopId, 'Job card');

    if (!ALLOWED_TRANSITIONS[jobCard.status].includes(nextStatus)) {
      throw new ValidationError(
        `Cannot transition job card from "${jobCard.status}" to "${nextStatus}"`,
        { currentStatus: jobCard.status, requestedStatus: nextStatus },
      );
    }

    return this.repos.jobCards.update(id, workshopId, { status: nextStatus });
  }

  async addItem(workshopId: string, jobCardId: string, input: AddJobCardItemInput) {
    const jobCard = await this.repos.jobCards.findByIdOrThrow(jobCardId, workshopId, 'Job card');
    if (jobCard.status === 'invoiced' || jobCard.status === 'paid') {
      throw new ValidationError('Cannot add items to a job card that has already been invoiced');
    }
    return this.repos.jobCards.addItem({ job_card_id: jobCardId, ...input });
  }

  async removeItem(workshopId: string, jobCardId: string, itemId: string) {
    const jobCard = await this.repos.jobCards.findByIdOrThrow(jobCardId, workshopId, 'Job card');
    if (jobCard.status === 'invoiced' || jobCard.status === 'paid') {
      throw new ValidationError('Cannot remove items from a job card that has already been invoiced');
    }
    await this.repos.jobCards.removeItem(itemId);
  }
}
