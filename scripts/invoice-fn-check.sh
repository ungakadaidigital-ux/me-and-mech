#!/usr/bin/env bash
# F6 check: generate_invoice_from_job_card. All writes are rolled back.
# Checks: grants, cross-tenant, bad status, positive path (+ second call refused),
# ZERO_TOTAL (migration 038), rollback completeness.
set -uo pipefail
URL="${1:-${TEST_DATABASE_URL:-}}"
[ -n "$URL" ] || { echo "BLOCKED | DB URL தேவை"; exit 2; }
case "$URL" in
  *localhost*|*127.0.0.1*) ;;
  *) if [ -z "${STAGING_REF:-}" ] || [[ "$URL" != *"$STAGING_REF"* ]]; then
       echo "BLOCKED | staging/local அல்லாத DB"; exit 2
     fi ;;
esac
REPORT="$(mktemp)"
psql "$URL" -X -q -v ON_ERROR_STOP=1 >"$REPORT" 2>&1 <<'SQL'
do $$
declare
  fn text := 'public.generate_invoice_from_job_card(uuid,uuid)';
  ws_a uuid; ws_b uuid; jc_a uuid; jc_bad uuid; ws_bad uuid; jc_ok uuid; ws_ok uuid;
  jc_z uuid; ws_z uuid;
  v_inv uuid; msg text; stage text;
  fixture boolean := false;
  n_it int; n_li int; st_call text; st_before text; st_after text;
  inv_before int; inv_after int; cnt_before int; cnt_after int;
  z_msg text; z_stage text; z_st_before text; z_st_after text;
  z_inv_before int; z_inv_after int; z_cnt_before int; z_cnt_after int;
  z_sum_before numeric; z_sum_after numeric;
  yr int := extract(year from (now() at time zone 'Asia/Kolkata'))::int;
begin
  -- 1. grants
  if has_function_privilege('anon', fn, 'execute') or has_function_privilege('authenticated', fn, 'execute') then
    raise notice 'RESULT|FAIL|grants: anon/authenticated can execute';
  elsif not has_function_privilege('service_role', fn, 'execute') then
    raise notice 'RESULT|FAIL|grants: service_role cannot execute';
  else
    raise notice 'RESULT|PASS|grants';
  end if;

  -- 2. cross-tenant refused
  select id, workshop_id into jc_a, ws_a from job_cards limit 1;
  select id into ws_b from workshops where id <> ws_a limit 1;
  if jc_a is null or ws_b is null then
    raise notice 'RESULT|INCONCLUSIVE|cross-tenant: தரவு இல்லை';
  else
    msg := null;
    begin
      perform public.generate_invoice_from_job_card(ws_b, jc_a);
      msg := 'SUCCEEDED';
      raise exception 'ROLLBACK_MARK';
    exception when others then
      if msg is null then msg := sqlerrm; end if;
    end;
    if msg = 'JOB_CARD_NOT_FOUND' then raise notice 'RESULT|PASS|cross-tenant refused';
    else raise notice 'RESULT|FAIL|cross-tenant: %', msg; end if;
  end if;

  -- 3. bad status
  select id, workshop_id into jc_bad, ws_bad from job_cards where status::text <> 'in_progress' limit 1;
  if jc_bad is null then
    raise notice 'RESULT|INCONCLUSIVE|bad-status: தரவு இல்லை';
  else
    msg := null;
    begin
      perform public.generate_invoice_from_job_card(ws_bad, jc_bad);
      msg := 'SUCCEEDED';
      raise exception 'ROLLBACK_MARK';
    exception when others then
      if msg is null then msg := sqlerrm; end if;
    end;
    if msg = 'JOB_CARD_BAD_STATUS' then raise notice 'RESULT|PASS|bad-status refused';
    else raise notice 'RESULT|FAIL|bad-status: %', msg; end if;
  end if;

  -- 4. positive path (fixture inside rolled-back subtransaction if needed)
  select jc.id, jc.workshop_id into jc_ok, ws_ok
    from job_cards jc
   where jc.status::text = 'in_progress'
     and exists (select 1 from job_card_items i where i.job_card_id = jc.id)
     and not exists (select 1 from invoices v where v.job_card_id = jc.id)
   limit 1;
  if jc_ok is null then
    fixture := true;
    select jc.id, jc.workshop_id into jc_ok, ws_ok
      from job_cards jc
     where exists (select 1 from job_card_items i where i.job_card_id = jc.id)
       and exists (select 1 from invoices v where v.job_card_id = jc.id)
     limit 1;
  end if;

  if jc_ok is null then
    raise notice 'RESULT|INCONCLUSIVE|positive: items உள்ள job card இல்லை';
  else
    select status::text into st_before from job_cards where id = jc_ok;
    select count(*) into inv_before from invoices where job_card_id = jc_ok;
    select coalesce(max(last_number), -1) into cnt_before
      from workshop_invoice_counters where workshop_id = ws_ok and year = yr;
    msg := null; stage := 'fixture';
    begin
      if fixture then
        delete from invoice_line_items where invoice_id in (select id from invoices where job_card_id = jc_ok);
        delete from invoices where job_card_id = jc_ok;
        update job_cards set status = 'in_progress' where id = jc_ok;
      end if;
      stage := 'call';
      v_inv := public.generate_invoice_from_job_card(ws_ok, jc_ok);
      select count(*) into n_li from invoice_line_items where invoice_id = v_inv;
      select count(*) into n_it from job_card_items where job_card_id = jc_ok;
      select status::text into st_call from job_cards where id = jc_ok;
      msg := 'ok';
      begin
        perform public.generate_invoice_from_job_card(ws_ok, jc_ok);
        msg := 'second=SUCCEEDED';
      exception when others then
        msg := 'second=' || sqlerrm;
      end;
      raise exception 'ROLLBACK_MARK';
    exception when others then
      if msg is null then msg := stage || ' ERROR ' || sqlerrm; end if;
    end;

    if msg like 'fixture ERROR%' then
      raise notice 'RESULT|INCONCLUSIVE|positive: fixture தயாரிக்க முடியவில்லை (%)', msg;
    elsif n_li = n_it and n_it > 0 and st_call = 'invoiced' and msg = 'second=JOB_CARD_BAD_STATUS' then
      raise notice 'RESULT|PASS|positive (fixture=% items=%/% status=% second refused)', fixture, n_li, n_it, st_call;
    else
      raise notice 'RESULT|FAIL|positive: fixture=% items=%/% status=% %', fixture, n_li, n_it, st_call, msg;
    end if;

    if msg not like 'fixture ERROR%' then
      select status::text into st_after from job_cards where id = jc_ok;
      select count(*) into inv_after from invoices where job_card_id = jc_ok;
      select coalesce(max(last_number), -1) into cnt_after
        from workshop_invoice_counters where workshop_id = ws_ok and year = yr;
      if st_after = st_before and inv_after = inv_before and cnt_after = cnt_before then
        raise notice 'RESULT|PASS|rollback complete (status, invoices, counter unchanged)';
      else
        raise notice 'RESULT|FAIL|rollback: status % -> %, invoices % -> %, counter % -> %',
          st_before, st_after, inv_before, inv_after, cnt_before, cnt_after;
      end if;
    end if;
  end if;

  -- 5. ZERO_TOTAL (migration 038): items exist but every line is ₹0 -> refused. All writes rolled back.
  --    Prefer a job card with no invoice so the fixture touches as little as possible.
  select jc.id, jc.workshop_id into jc_z, ws_z
    from job_cards jc
   where exists (select 1 from job_card_items i where i.job_card_id = jc.id)
   order by exists (select 1 from invoices v where v.job_card_id = jc.id), jc.created_at
   limit 1;
  if jc_z is null then
    raise notice 'RESULT|INCONCLUSIVE|zero-total: items உள்ள job card இல்லை';
  else
    select status::text into z_st_before from job_cards where id = jc_z;
    select count(*) into z_inv_before from invoices where job_card_id = jc_z;
    select coalesce(sum(amount), 0) into z_sum_before from job_card_items where job_card_id = jc_z;
    select coalesce(max(last_number), -1) into z_cnt_before
      from workshop_invoice_counters where workshop_id = ws_z and year = yr;
    z_msg := null; z_stage := 'fixture';
    begin
      delete from invoice_line_items where invoice_id in (select id from invoices where job_card_id = jc_z);
      delete from invoices where job_card_id = jc_z;
      update job_cards set status = 'in_progress' where id = jc_z;
      update job_card_items set rate = 0 where job_card_id = jc_z;
      z_stage := 'call';
      perform public.generate_invoice_from_job_card(ws_z, jc_z);
      z_msg := 'SUCCEEDED';
      raise exception 'ROLLBACK_MARK';
    exception when others then
      if z_msg is null then z_msg := z_stage || ' ERROR ' || sqlerrm; end if;
    end;

    if z_msg like 'fixture ERROR%' then
      raise notice 'RESULT|INCONCLUSIVE|zero-total: fixture தயாரிக்க முடியவில்லை (%)', z_msg;
    elsif z_msg = 'call ERROR ZERO_TOTAL' then
      raise notice 'RESULT|PASS|zero-total refused';
    else
      raise notice 'RESULT|FAIL|zero-total: %', z_msg;
    end if;

    if z_msg not like 'fixture ERROR%' then
      select status::text into z_st_after from job_cards where id = jc_z;
      select count(*) into z_inv_after from invoices where job_card_id = jc_z;
      select coalesce(sum(amount), 0) into z_sum_after from job_card_items where job_card_id = jc_z;
      select coalesce(max(last_number), -1) into z_cnt_after
        from workshop_invoice_counters where workshop_id = ws_z and year = yr;
      if z_st_after = z_st_before and z_inv_after = z_inv_before and z_sum_after = z_sum_before and z_cnt_after = z_cnt_before then
        raise notice 'RESULT|PASS|zero-total rollback complete (status, invoices, item totals, counter unchanged)';
      else
        raise notice 'RESULT|FAIL|zero-total rollback: status % -> %, invoices % -> %, items % -> %, counter % -> %',
          z_st_before, z_st_after, z_inv_before, z_inv_after, z_sum_before, z_sum_after, z_cnt_before, z_cnt_after;
      end if;
    end if;
  end if;
end $$;
SQL
RC=$?
cat "$REPORT"
P=$(grep -c 'RESULT|PASS' "$REPORT"); F=$(grep -c 'RESULT|FAIL' "$REPORT"); I=$(grep -c 'RESULT|INCONCLUSIVE' "$REPORT")
echo "SUMMARY | pass=$P fail=$F inconclusive=$I psql_rc=$RC"
[ "$RC" -eq 0 ] && [ "$F" -eq 0 ] && [ "$I" -eq 0 ]
