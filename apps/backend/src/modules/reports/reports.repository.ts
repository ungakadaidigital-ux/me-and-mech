import type { SupabaseClient } from '@supabase/supabase-js';
import { summariseMoney, sumPaidSince, type InvoiceMoneyRow } from './money-summary';

/** PostgREST returns at most 1000 rows per request; money sums must never silently stop at that limit. */
const PAGE_SIZE = 1000;

async function fetchAllPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await fetchPage(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const rows = data ?? [];
    all.push(...rows);
    if (rows.length < PAGE_SIZE) break;
  }
  return all;
}

/**
 * PKG-035 — Reports & Analytics Module.
 * Aggregate queries don't fit the row-shaped BaseRepository pattern
 * cleanly, so this repository is hand-rolled rather than extending it —
 * same reasoning as WorkshopRepository in Part 2.
 */
export class ReportsRepository {
  constructor(private readonly client: SupabaseClient) {}

  /**
   * Real money from the invoices' own line items (invoices has no total column):
   *  - paid rows: invoices PAID with paid_at inside the window
   *  - unpaid rows: every invoice not fully paid (any age)
   * Until the payments table exists (migration 039) a "paid" invoice counts as fully paid.
   */
  private async fetchMoneyRows(workshopId: string, sinceIso: string) {
    const select = 'payment_status, paid_at, invoice_line_items(amount)';

    const paidRows = await fetchAllPages<InvoiceMoneyRow>(
      (from, to) =>
        this.client
          .from('invoices')
          .select(select)
          .eq('workshop_id', workshopId)
          .eq('payment_status', 'PAID')
          .gte('paid_at', sinceIso)
          .order('id')
          .range(from, to) as unknown as PromiseLike<{ data: InvoiceMoneyRow[] | null; error: unknown }>,
    );

    const unpaidRows = await fetchAllPages<InvoiceMoneyRow>(
      (from, to) =>
        this.client
          .from('invoices')
          .select(select)
          .eq('workshop_id', workshopId)
          .neq('payment_status', 'PAID')
          .order('id')
          .range(from, to) as unknown as PromiseLike<{ data: InvoiceMoneyRow[] | null; error: unknown }>,
    );

    return { paidRows, unpaidRows };
  }

  async revenueSummary(workshopId: string, sinceIso: string) {
    const { paidRows, unpaidRows } = await this.fetchMoneyRows(workshopId, sinceIso);
    return summariseMoney(paidRows, unpaidRows);
  }

  /**
   * Everything the home screen needs in ONE request (the staging host is slow to wake; fewer round trips):
   *  - todayJobs: job cards created since today's IST midnight
   *  - openJobs: draft + in_progress job cards (any age)
   *  - completedToday: invoices created today (a job is finished when it is billed)
   *  - collectionToday: totals of invoices paid today
   *  - pendingCount / pendingAmount: invoices not fully paid
   *  - revenue30Amount: totals of invoices paid in the window
   * todayStartIso must not be earlier than sinceIso's window start (the route guarantees this).
   */
  async dashboardSummary(workshopId: string, todayStartIso: string, sinceIso: string) {
    const [jobsToday, openJobs, billsToday, rows] = await Promise.all([
      this.client
        .from('job_cards')
        .select('id', { count: 'exact', head: true })
        .eq('workshop_id', workshopId)
        .gte('created_at', todayStartIso),
      this.client
        .from('job_cards')
        .select('id', { count: 'exact', head: true })
        .eq('workshop_id', workshopId)
        .in('status', ['draft', 'in_progress']),
      this.client
        .from('invoices')
        .select('id', { count: 'exact', head: true })
        .eq('workshop_id', workshopId)
        .gte('created_at', todayStartIso),
      this.fetchMoneyRows(workshopId, sinceIso),
    ]);

    for (const result of [jobsToday, openJobs, billsToday]) {
      if (result.error) throw result.error;
    }

    const money = summariseMoney(rows.paidRows, rows.unpaidRows);
    return {
      todayJobs: jobsToday.count ?? 0,
      openJobs: openJobs.count ?? 0,
      completedToday: billsToday.count ?? 0,
      collectionToday: sumPaidSince(rows.paidRows, Date.parse(todayStartIso)),
      pendingCount: money.pendingCount,
      pendingAmount: money.pendingAmount,
      revenue30Amount: money.revenueAmount,
    };
  }

  async jobCardCounts(workshopId: string, sinceIso: string) {
    const { data, error } = await this.client
      .from('job_cards')
      .select('status')
      .eq('workshop_id', workshopId)
      .gte('created_at', sinceIso);
    if (error) throw error;

    const rows = data ?? [];
    const byStatus: Record<string, number> = {};
    for (const row of rows) {
      byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
    }
    return { total: rows.length, byStatus };
  }

  /** "Time saved" is voice-usage count as a proxy — the actual minutes-saved
   * estimate is a product/marketing calculation (voice sessions * avg manual
   * entry time), computed on the mobile client from this raw count, not here. */
  async voiceUsageCount(workshopId: string, sinceIso: string): Promise<number> {
    const { count, error } = await this.client
      .from('voice_sessions')
      .select('id', { count: 'exact', head: true })
      .eq('workshop_id', workshopId)
      .gte('created_at', sinceIso);
    if (error) throw error;
    return count ?? 0;
  }

  async topCustomers(workshopId: string, limit: number) {
    const { data, error } = await this.client
      .from('job_cards')
      .select('customer_id, customers(name)')
      .eq('workshop_id', workshopId);
    if (error) throw error;

    const counts = new Map<string, { name: string; count: number }>();
    for (const row of (data ?? []) as any[]) {
      const existing = counts.get(row.customer_id);
      const name = row.customers?.name ?? 'Unknown';
      counts.set(row.customer_id, { name, count: (existing?.count ?? 0) + 1 });
    }

    return [...counts.entries()]
      .map(([customerId, v]) => ({ customerId, ...v }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);
  }
}
