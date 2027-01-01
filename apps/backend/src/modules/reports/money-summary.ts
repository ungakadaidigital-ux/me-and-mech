/**
 * Money maths for the dashboard. Pure functions (no database) so they can be unit-tested.
 * Amounts are summed as whole paise (integers) to avoid floating-point drift, and returned as strings
 * ("money travels as strings" rule).
 */

export interface InvoiceMoneyRow {
  payment_status: string;
  paid_at: string | null;
  /** Embedded rows from `invoice_line_items(amount)`; `amount` is a generated NUMERIC(10,2) column. */
  invoice_line_items: Array<{ amount: number | string | null }> | null;
}

export interface MoneySummary {
  /** paidCount + pendingCount (kept for older app builds) */
  totalInvoices: number;
  /** invoices paid in the window (by paid_at) */
  paidCount: number;
  /** all invoices not fully paid (PENDING and PARTIALLY_PAID), regardless of age */
  pendingCount: number;
  /** sum of the totals of invoices paid in the window, e.g. "405.00" */
  revenueAmount: string;
  /** sum of the totals of all unpaid invoices, e.g. "5250.00" */
  pendingAmount: string;
}

const toPaise = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

export function invoiceTotalPaise(row: InvoiceMoneyRow): number {
  return (row.invoice_line_items ?? []).reduce((sum, item) => sum + toPaise(item.amount), 0);
}

export function formatPaise(paise: number): string {
  return (paise / 100).toFixed(2);
}

export function summariseMoney(paidRows: InvoiceMoneyRow[], unpaidRows: InvoiceMoneyRow[]): MoneySummary {
  const revenuePaise = paidRows.reduce((sum, row) => sum + invoiceTotalPaise(row), 0);
  const pendingPaise = unpaidRows.reduce((sum, row) => sum + invoiceTotalPaise(row), 0);
  return {
    totalInvoices: paidRows.length + unpaidRows.length,
    paidCount: paidRows.length,
    pendingCount: unpaidRows.length,
    revenueAmount: formatPaise(revenuePaise),
    pendingAmount: formatPaise(pendingPaise),
  };
}

/**
 * Total of the paid invoices whose paid_at is at or after sinceMs. Timestamps are parsed as dates,
 * never compared as text (PostgREST returns "+00:00" while toISOString() returns "Z").
 */
export function sumPaidSince(paidRows: InvoiceMoneyRow[], sinceMs: number): string {
  const paise = paidRows.reduce((sum, row) => {
    const paidMs = row.paid_at ? Date.parse(row.paid_at) : NaN;
    return Number.isFinite(paidMs) && paidMs >= sinceMs ? sum + invoiceTotalPaise(row) : sum;
  }, 0);
  return formatPaise(paise);
}
