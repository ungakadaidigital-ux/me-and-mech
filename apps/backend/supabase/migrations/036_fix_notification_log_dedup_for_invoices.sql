-- 036: legacy dedup removal + invoice index fix
-- The old (phone, template_id, day) uniqueness may be a CONSTRAINT or a plain index.
do $$
begin
  if exists (
    select 1 from pg_constraint
     where conrelid = 'public.notification_log'::regclass
       and conname = 'notification_log_dedup'
  ) then
    alter table public.notification_log drop constraint notification_log_dedup;
  end if;
end $$;

drop index if exists public.notification_log_dedup;

-- Invoice delivery is throttled by app-level limits (per invoice / workshop / recipient);
-- a DB-level unique index would break retries after a failed send and legitimate resends.
drop index if exists public.notification_log_dedup_invoice;

create index if not exists notification_log_invoice_lookup
  on public.notification_log ((metadata->>'invoice_id'), sent_at)
  where template_id = 'me_mech_invoice_delivery';
