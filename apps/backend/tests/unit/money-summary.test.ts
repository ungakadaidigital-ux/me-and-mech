import { describe, it, expect } from 'vitest';
import { summariseMoney, formatPaise, type InvoiceMoneyRow } from '../../src/modules/reports/money-summary';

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
