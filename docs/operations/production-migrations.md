# Production migrations (manual, in order)

Applies: 034, 035, 036. Files must be the exact ones tested on staging.

Before:
- [ ] Fresh backup / restore point exists (note time + ID)
- [ ] Staging dry-run says "Remote database is up to date"
- [ ] Not on a Friday; team available

Apply, one at a time, in SQL Editor (production project), in this order:
- [ ] 034_create_generate_invoice_function.sql
- [ ] 035_adjust_notification_log_dedup_for_invoices.sql
- [ ] 036_fix_notification_log_dedup_for_invoices.sql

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

Record: date, who applied, backup ID, verify results.
