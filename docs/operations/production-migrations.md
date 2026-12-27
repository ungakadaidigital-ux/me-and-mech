# Production migrations (manual, in order)

Applies: 034, 035, 036, 037, 038. Files must be the exact ones tested on staging.

Order is fixed: migrations 034 to 038 first, then the production backend deploy, then the production APK.
Do NOT deploy the new backend before 038. It writes job_cards.client_request_id, so every new job card would fail.

Before:
- [ ] Fresh backup / restore point exists (note time + ID)
- [ ] Staging dry-run says "Remote database is up to date"
- [ ] Not on a Friday; team available
- [ ] SQL Editor is on the PRODUCTION project (not staging ref kqkuncbdsozrboheybia)
- [ ] pg_cron is enabled (needed by 037):
      select extname from pg_extension where extname = 'pg_cron';
      Expected: one row. Otherwise enable it in Dashboard > Database > Extensions.

Apply, one at a time, in SQL Editor (production project), in this order.
Run the verify for each step before moving to the next:
- [ ] 034_create_generate_invoice_function.sql
- [ ] 035_adjust_notification_log_dedup_for_invoices.sql
- [ ] 036_fix_notification_log_dedup_for_invoices.sql
- [ ] 037_*.sql  (trial end at IST midnight, Sunday/holiday grace, public_holidays, cron sweep)
- [ ] 038_*.sql  (job_cards.client_request_id idempotency, ZERO_TOTAL check in invoice function)

Files are in apps/backend/supabase/migrations/.

Verify (read-only):
1. select p.proname,
          has_function_privilege('anon', p.oid, 'execute') as anon_ok,
          has_function_privilege('authenticated', p.oid, 'execute') as auth_ok,
          has_function_privilege('service_role', p.oid, 'execute') as svc_ok
     from pg_proc p where p.proname = 'generate_invoice_from_job_card';
   Expected: false | false | true
2. select indexname from pg_indexes where tablename = 'notification_log' order by 1;
   Expected: no idx_notification_log_dedup, no notification_log_dedup_invoice;
   notification_log_dedup_non_invoice and notification_log_invoice_lookup present.
3. (after 037)
   select to_regclass('public.public_holidays') is not null as holidays_table,
          exists (select 1 from pg_proc where proname = 'trial_lock_at') as lock_fn,
          (select count(*) from cron.job where jobname = 'trial-to-read-only-sweep') as sweep_jobs;
   Expected: true | true | 1
   Also: select count(*) from public_holidays;  (must be greater than 0; note the count)
4. (after 038)
   select (select count(*) from pg_indexes where indexname = 'uq_job_cards_workshop_client_request') as idx,
          (select prosrc like '%ZERO_TOTAL%' from pg_proc where proname = 'generate_invoice_from_job_card') as fn_ok;
   Expected: 1 | true

Notes:
- public_holidays holds the 2027 list only. Add 2028 before December 2027.
- Never run scripts/invoice-fn-check.sh or seed scripts against production (staging/local only).
- No down-migrations. If something is wrong, write a forward fix migration.
- If production is later connected to the migrate workflow, mark 034-038 as applied
  with `supabase migration repair` first, so they do not run twice.

Record: date, who applied, backup ID, verify results
