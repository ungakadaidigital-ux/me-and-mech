import type { SupabaseClient } from '@supabase/supabase-js';
import { WATI_TEMPLATES } from '../../config/wati-templates';
import { phoneVariants } from '../../lib/phone';

/**
 * F7 — abuse limits for invoice WhatsApp delivery, counted from notification_log
 * (DB-based on purpose: no Redis dependency). Starting values — tune after beta data.
 * Soft limits: two truly simultaneous requests can exceed a limit by one.
 */
export const INVOICE_WA_LIMITS = {
  PER_WORKSHOP_PER_HOUR: 30,
  PER_WORKSHOP_PER_DAY: 200,
  PER_INVOICE_PER_DAY: 3,
  PER_RECIPIENT_PER_DAY: 5, // across ALL workshops
} as const;

export type WhatsAppLimitReason =
  | 'limit_workshop_hour'
  | 'limit_workshop_day'
  | 'limit_invoice_day'
  | 'limit_recipient_day';

/** Accepts "98400 12345", "+91 98400 12345", "919840012345"; returns 10 digits or null. */
export function normaliseIndianMobile(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/\D/g, '');
  const ten = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  return /^[6-9]\d{9}$/.test(ten) ? ten : null;
}

async function countInvoiceSends(
  admin: SupabaseClient,
  since: Date,
  f: { workshopId?: string; phone?: string; invoiceId?: string; excludeFailed?: boolean },
): Promise<number> {
  let q = admin
    .from('notification_log')
    .select('*', { count: 'exact', head: true })
    .eq('template_id', WATI_TEMPLATES.INVOICE_DELIVERY)
    .gte('sent_at', since.toISOString());
  if (f.workshopId) q = q.eq('workshop_id', f.workshopId);
  if (f.phone) q = q.in('phone', phoneVariants(f.phone));
  if (f.invoiceId) q = q.eq('metadata->>invoice_id', f.invoiceId);
  if (f.excludeFailed) q = q.neq('status', 'failed');
  const { count, error } = await q;
  if (error) {
    throw new Error(`notification_log count failed: ${error.message}`);
  }
  return count ?? 0;
}

export async function checkInvoiceWhatsAppLimits(
  admin: SupabaseClient,
  p: { workshopId: string; invoiceId: string; phone: string },
): Promise<WhatsAppLimitReason | null> {
  const now = Date.now();
  const hourAgo = new Date(now - 60 * 60 * 1000);
  const dayAgo = new Date(now - 24 * 60 * 60 * 1000);

  const [wsHour, wsDay, perInvoice, perRecipient] = await Promise.all([
    countInvoiceSends(admin, hourAgo, { workshopId: p.workshopId }),
    countInvoiceSends(admin, dayAgo, { workshopId: p.workshopId }),
    countInvoiceSends(admin, dayAgo, { workshopId: p.workshopId, invoiceId: p.invoiceId, excludeFailed: true }),
    countInvoiceSends(admin, dayAgo, { phone: p.phone, excludeFailed: true }),
  ]);

  if (wsHour >= INVOICE_WA_LIMITS.PER_WORKSHOP_PER_HOUR) return 'limit_workshop_hour';
  if (wsDay >= INVOICE_WA_LIMITS.PER_WORKSHOP_PER_DAY) return 'limit_workshop_day';
  if (perInvoice >= INVOICE_WA_LIMITS.PER_INVOICE_PER_DAY) return 'limit_invoice_day';
  if (perRecipient >= INVOICE_WA_LIMITS.PER_RECIPIENT_PER_DAY) return 'limit_recipient_day';
  return null;
}
