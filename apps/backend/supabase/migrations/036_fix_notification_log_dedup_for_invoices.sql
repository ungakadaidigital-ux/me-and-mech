-- 036: remove legacy all-template dedup index and the per-invoice unique index.
-- Non-invoice templates keep their DB-level backstop via notification_log_dedup_non_invoice.
drop index if exists public.idx_notification_log_dedup;

-- Invoice delivery is throttled by app-level limits (per invoice / workshop / recipient);
-- a unique index would break retries after a failed send and legitimate resends.
drop index if exists public.notification_log_dedup_invoice;

create index if not exists notification_log_invoice_lookup
  on public.notification_log ((metadata->>'invoice_id'), sent_at)
  where template_id = 'me_mech_invoice_delivery';
