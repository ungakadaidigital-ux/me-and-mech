import type { SupabaseClient } from '@supabase/supabase-js';
import type { JobCard, JobCardItem, JobCardStatus } from '@me-and-mech/shared';
import { BaseRepository } from './base.repository';
import { rowToCamel, rowsToCamel } from '../../lib/case-mapping';

export interface JobCardInsert {
  workshop_id: string;
  customer_id: string;
  vehicle_id: string;
  job_date?: string;
  job_type: string;
  km?: number;
  notes?: string;
  status?: JobCardStatus;
  /** Client-generated idempotency key (migration 038). Unique per workshop when present. */
  client_request_id?: string;
}

export interface JobCardUpdate {
  status?: JobCardStatus;
  km?: number;
  notes?: string;
}

export interface JobCardItemInsert {
  job_card_id: string;
  item_type: 'labour' | 'part';
  description: string;
  quantity: number;
  rate: string;
}

/** Display names for a page of job cards (list screens show who/which vehicle, not just ids). */
export interface JobCardDisplayLabels {
  customerNames: Map<string, string>;
  vehicleNumbers: Map<string, string>;
}

/** Postgres unique-violation error code. */
const UNIQUE_VIOLATION = '23505';

export class JobCardRepository extends BaseRepository<JobCard, JobCardInsert, JobCardUpdate> {
  constructor(client: SupabaseClient) {
    super(client, 'job_cards');
  }

  /** Job card count in a rolling window — used by the referral success
   * trigger (PKG-034) to check the "3 job cards within 7 days" condition. */
  async countSince(workshopId: string, sinceIso: string): Promise<number> {
    const { count, error } = await this.client
      .from('job_cards')
      .select('id', { count: 'exact', head: true })
      .eq('workshop_id', workshopId)
      .gte('created_at', sinceIso);
    if (error) throw error;
    return count ?? 0;
  }

  /** The job card a client already created with this idempotency key, if any (workshop-scoped). */
  async findByClientRequestId(workshopId: string, clientRequestId: string): Promise<JobCard | null> {
    const { data, error } = await this.client
      .from('job_cards')
      .select('*')
      .eq('workshop_id', workshopId)
      .eq('client_request_id', clientRequestId)
      .maybeSingle();
    if (error) throw error;
    return rowToCamel<JobCard>(data);
  }

  /**
   * Insert that survives a retry race. If two requests carry the same client_request_id and
   * both pass the service's pre-check, the unique index rejects the second; we then return the
   * winner's row with created=false so the caller must not add items a second time.
   */
  async createIdempotent(input: JobCardInsert): Promise<{ jobCard: JobCard; created: boolean }> {
    const { data, error } = await this.client.from('job_cards').insert(input).select().single();
    if (!error) return { jobCard: rowToCamel<JobCard>(data) as JobCard, created: true };

    if (error.code === UNIQUE_VIOLATION && input.client_request_id) {
      const existing = await this.findByClientRequestId(input.workshop_id, input.client_request_id);
      if (existing) return { jobCard: existing, created: false };
    }
    throw error;
  }

  /**
   * Customer names and vehicle numbers for a page of job cards: two batched queries (never one per row),
   * both scoped to the workshop. Ids that are not found are simply absent from the maps.
   */
  async findDisplayLabels(workshopId: string, customerIds: string[], vehicleIds: string[]): Promise<JobCardDisplayLabels> {
    const customerNames = new Map<string, string>();
    const vehicleNumbers = new Map<string, string>();
    const cIds = [...new Set(customerIds)];
    const vIds = [...new Set(vehicleIds)];

    if (cIds.length > 0) {
      const { data, error } = await this.client.from('customers').select('id, name').eq('workshop_id', workshopId).in('id', cIds);
      if (error) throw error;
      for (const row of data ?? []) customerNames.set(row.id as string, row.name as string);
    }
    if (vIds.length > 0) {
      const { data, error } = await this.client.from('vehicles').select('id, vehicle_number').eq('workshop_id', workshopId).in('id', vIds);
      if (error) throw error;
      for (const row of data ?? []) vehicleNumbers.set(row.id as string, row.vehicle_number as string);
    }
    return { customerNames, vehicleNumbers };
  }

  /**
   * Total of each job card's items, in whole paise, for a page of job cards (one batched query).
   * The ids come from job cards of the caller's own workshop; RLS on the child table still applies.
   */
  async findTotals(jobCardIds: string[]): Promise<Map<string, number>> {
    const totals = new Map<string, number>();
    const ids = [...new Set(jobCardIds)];
    if (ids.length === 0) return totals;

    const { data, error } = await this.client.from('job_card_items').select('job_card_id, quantity, rate').in('job_card_id', ids);
    if (error) throw error;
    for (const row of data ?? []) {
      const paise = Math.round(Number(row.quantity) * Number(row.rate) * 100);
      if (!Number.isFinite(paise)) continue;
      const id = row.job_card_id as string;
      totals.set(id, (totals.get(id) ?? 0) + paise);
    }
    return totals;
  }

  async addItem(item: JobCardItemInsert): Promise<JobCardItem> {
    const { data, error } = await this.client.from('job_card_items').insert(item).select().single();
    if (error) throw error;
    return rowToCamel<JobCardItem>(data) as JobCardItem;
  }

  async findItems(jobCardId: string): Promise<JobCardItem[]> {
    const { data, error } = await this.client.from('job_card_items').select('*').eq('job_card_id', jobCardId);
    if (error) throw error;
    return rowsToCamel<JobCardItem>(data);
  }

  async removeItem(itemId: string): Promise<void> {
    const { error } = await this.client.from('job_card_items').delete().eq('id', itemId);
    if (error) throw error;
  }
}
