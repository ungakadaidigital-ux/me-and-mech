import { describe, it, expect } from 'vitest';
import { summariseMoney, formatPaise, sumPaidSince, type InvoiceMoneyRow } from '../../src/modules/reports/money-summary';

const row = (status: string, amounts: Array<number | string | null>, paidAt: string | null = null): InvoiceMoneyRow => ({
  payment_status: status,
  paid_at: paidAt,
  invoice_line_items: amounts.map((amount) => ({ amount })),
});

describe('summariseMoney', () => {
  it('sums revenue from paid invoices and pending from unpaid ones, never from a count', () => {
    const paid = [row('PAID', [330], '2026-12-20T10:00:00Z'), row('PAID', [75], '2026-12-21T10:00:00Z')];
    const unpaid = [row('PENDING', [10]), row('PARTIALLY_PAID', [500, 250])];
    expect(summariseMoney(paid, unpaid)).toEqual({
      totalInvoices: 4,
      paidCount: 2,
      pendingCount: 2,
      revenueAmount: '405.00',
      pendingAmount: '760.00',
    });
  });

  it('does not drift on decimals (0.1 + 0.2)', () => {
    expect(summariseMoney([row('PAID', [0.1, 0.2])], []).revenueAmount).toBe('0.30');
  });

  it('accepts amounts as strings and treats missing/invalid amounts as zero', () => {
    const summary = summariseMoney([row('PAID', ['55.00', null, 'abc'])], [{ payment_status: 'PENDING', paid_at: null, invoice_line_items: null }]);
    expect(summary.revenueAmount).toBe('55.00');
    expect(summary.pendingAmount).toBe('0.00');
    expect(summary.pendingCount).toBe(1);
  });

  it('is all zeros when there are no invoices', () => {
    expect(summariseMoney([], [])).toEqual({
      totalInvoices: 0,
      paidCount: 0,
      pendingCount: 0,
      revenueAmount: '0.00',
      pendingAmount: '0.00',
    });
  });

  it('formats paise with two decimals', () => {
    expect(formatPaise(40500)).toBe('405.00');
    expect(formatPaise(5)).toBe('0.05');
  });
});

describe('sumPaidSince', () => {
  const since = Date.parse('2026-12-27T18:30:00Z');

  it('counts only invoices paid at or after the cut-off, whatever the timestamp format', () => {
    const rows = [
      row('PAID', [100], '2026-12-27T18:30:00+00:00'), // exactly at the cut-off: counted
      row('PAID', [50], '2026-12-28T09:00:00.000Z'), // after: counted
      row('PAID', [999], '2026-12-27T18:29:59Z'), // before: not counted
      row('PAID', [777], null), // no paid_at: not counted
    ];
    expect(sumPaidSince(rows, since)).toBe('150.00');
  });

  it('is 0.00 when nothing was paid in the period', () => {
    expect(sumPaidSince([], since)).toBe('0.00');
  });
});
