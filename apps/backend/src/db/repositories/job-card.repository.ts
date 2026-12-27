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
