-- 035_adjust_notification_log_dedup_for_invoices.sql
BEGIN;

DROP INDEX IF EXISTS public.notification_log_dedup;

-- Non-invoice templates keep the daily (phone, template_id, UTC day) dedup.
CREATE UNIQUE INDEX notification_log_dedup_non_invoice
  ON public.notification_log (phone, template_id, (((sent_at AT TIME ZONE 'UTC'))::date))
  WHERE template_id <> 'me_mech_invoice_delivery';

-- Invoice delivery allows multiple invoices on the same day, deduplicated per invoice_id.
CREATE UNIQUE INDEX notification_log_dedup_invoice
  ON public.notification_log (phone, template_id, (metadata->>'invoice_id'))
  WHERE template_id = 'me_mech_invoice_delivery'
    AND (metadata ? 'invoice_id');

COMMIT;
