#!/usr/bin/env bash
# 037 check: trial_lock_at (IST end-of-day lock, +1 day on Sunday/holiday) and the cron sweep. Read-only.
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
  r record;
  got timestamptz;
  n int;
begin
  for r in
    select * from (values
      ('monday',              '2027-01-04 10:00+05:30'::timestamptz, '2027-01-04 18:30+00'::timestamptz),
      ('sunday grace',        '2027-01-03 10:00+05:30'::timestamptz, '2027-01-04 18:30+00'::timestamptz),
      ('pongal grace',        '2027-01-15 20:00+05:30'::timestamptz, '2027-01-16 18:30+00'::timestamptz),
      ('saturday normal',     '2027-01-02 23:45+05:30'::timestamptz, '2027-01-02 18:30+00'::timestamptz),
      ('IST date not UTC',    '2027-01-03 02:00+05:30'::timestamptz, '2027-01-04 18:30+00'::timestamptz),
      ('republic day grace',  '2027-01-26 09:00+05:30'::timestamptz, '2027-01-27 18:30+00'::timestamptz),
      ('day after holiday',   '2027-01-18 10:00+05:30'::timestamptz, '2027-01-18 18:30+00'::timestamptz),
      ('bank-only no grace',  '2027-04-01 10:00+05:30'::timestamptz, '2027-04-01 18:30+00'::timestamptz)
    ) as t(name, ends, expected)
  loop
    got := public.trial_lock_at(r.ends);
    if got = r.expected then
      raise notice 'RESULT|PASS|%', r.name;
    else
      raise notice 'RESULT|FAIL|% got % expected %', r.name, got, r.expected;
    end if;
  end loop;

  begin
    select count(*) into n from cron.job
     where jobname = 'trial-to-read-only-sweep'
       and schedule = '30 * * * *'
       and command like '%trial_lock_at%';
    if n = 1 then raise notice 'RESULT|PASS|cron sweep uses trial_lock_at at :30';
    else raise notice 'RESULT|FAIL|cron sweep job not updated (matches=%)', n; end if;
  exception when undefined_table or invalid_schema_name then
    raise notice 'RESULT|INCONCLUSIVE|cron schema not available';
  end;
end $$;
SQL
RC=$?
cat "$REPORT"
P=$(grep -c 'RESULT|PASS' "$REPORT"); F=$(grep -c 'RESULT|FAIL' "$REPORT"); I=$(grep -c 'RESULT|INCONCLUSIVE' "$REPORT")
echo "SUMMARY | pass=$P fail=$F inconclusive=$I psql_rc=$RC"
[ "$RC" -eq 0 ] && [ "$F" -eq 0 ] && [ "$I" -eq 0 ]
