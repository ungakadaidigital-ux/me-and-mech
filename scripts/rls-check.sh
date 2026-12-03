#!/usr/bin/env bash
# PKG-010 RLS isolation check. LOCAL TEST DB ONLY.
# Part A (structural + policy expressions) is read-only and needs no seed.
# Part B (behavioural isolation) needs 2+ workshops; it creates role rls_tester + SELECT grants.
# Usage: bash scripts/rls-check.sh | grep -v '^PASS' | tee apps/backend/rls-report.txt
set -u
cd "$(dirname "$0")/.."
: "${TEST_DATABASE_URL:?TEST_DATABASE_URL not set}"
case "$TEST_DATABASE_URL" in
  *@db:*|*@localhost:*|*@127.0.0.1:*) ;;
  *) echo "ABORT: TEST_DATABASE_URL is not a local test DB"; exit 1;;
esac
clean(){ sed -E 's/^(psql:[^ ]+ )?NOTICE:  //'; }
ready(){ local i err
  for i in $(seq 1 30); do
    err=$(psql "$TEST_DATABASE_URL" -X -Atqc "select 1" 2>&1) && return 0
    sleep 2
  done
  echo "ABORT: cannot connect to Postgres after 60s. Last error:"
  echo "$err" | tail -n 3 | sed 's/^/     > /'
  echo "     > check: docker ps -a   |   docker logs me-and-mech-db-1 --tail 30   |   command -v psql"
  exit 1; }
# run ONE statement; report clearly if it fails or crashes the server
one(){ ready; local out
  if out=$(psql "$TEST_DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -c "$1" 2>&1); then return 0; fi
  echo "FAIL | statement failed: $1"; echo "$out" | tail -n 3 | sed 's/^/     > /'
  echo "$out" | grep -qiE "terminated|recovery mode|server closed" && \
    echo "     > Postgres CRASHED on this statement. See: docker logs me-and-mech-db-1 --tail 20"
  return 1; }

echo "=== Me & Mech RLS check $(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M IST') ==="
ready
N=$(psql "$TEST_DATABASE_URL" -Atc "select count(*) from workshops" 2>/dev/null || echo ERR)
echo "INFO | workshops in DB: $N"
[ "$N" = "ERR" ] && { echo "ABORT: cannot read workshops - apply migrations first (verify-static.sh)"; exit 1; }

echo "--- A. structural (read-only) ---"
psql "$TEST_DATABASE_URL" -X -q 2>&1 <<'SQL' | clean
DO $$
DECLARE t record; fails int := 0; n int := 0;
BEGIN
  FOR t IN
    SELECT c.relname AS tbl, c.relrowsecurity AS rls, c.relforcerowsecurity AS frc,
      (SELECT count(*) FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname) AS pol
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind='r' ORDER BY 1
  LOOP
    n := n + 1;
    IF t.rls AND t.pol > 0 THEN RAISE NOTICE 'PASS | % : RLS on, % polic(ies), force=%', t.tbl, t.pol, t.frc;
    ELSE RAISE NOTICE 'FAIL | % : RLS=% policies=% (review: intentional?)', t.tbl, t.rls, t.pol; fails := fails + 1; END IF;
  END LOOP;
  RAISE NOTICE 'SUMMARY | structural: tables=% fails=%', n, fails;
END $$;
SQL

echo "--- distinct policy expressions (send this) ---"
psql "$TEST_DATABASE_URL" -X -At -c "select distinct regexp_replace(left(coalesce(qual,with_check,'-'),110),'\s+',' ','g') from pg_policies where schemaname='public';"

if [ "$N" -lt 2 ]; then
  echo "NOT VERIFIED | behavioural isolation needs 2+ workshops with data (seed first)"
  echo "=== done ==="; exit 0
fi

echo "--- B. behavioural (as non-bypass role rls_tester) ---"
one "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='rls_tester') THEN CREATE ROLE rls_tester NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF; END \$\$;" || exit 1
one "GRANT rls_tester TO CURRENT_USER" || exit 1
one "GRANT USAGE ON SCHEMA public TO rls_tester" || exit 1
for t in $(psql "$TEST_DATABASE_URL" -Atc "select tablename from pg_tables where schemaname='public'"); do
  one "GRANT SELECT ON TABLE public.\"$t\" TO rls_tester" || { echo "ABORT: grant step failed at table $t"; exit 1; }
done

ready
psql "$TEST_DATABASE_URL" -X -q 2>&1 <<'SQL' | clean
DO $$
DECLARE
  t record; a uuid; b uuid; r text; own bigint; oth bigint; leak bigint; vis bigint;
  fails int := 0; tested int := 0; vac int := 0;
BEGIN
  SELECT id INTO a FROM workshops ORDER BY id LIMIT 1;
  SELECT id INTO b FROM workshops ORDER BY id OFFSET 1 LIMIT 1;
  FOR t IN
    SELECT table_name::text AS tbl, 'workshop_id'::text AS kc
    FROM information_schema.columns c
    WHERE c.table_schema='public' AND c.column_name='workshop_id'
      AND c.table_name IN (SELECT tablename FROM pg_tables WHERE schemaname='public')
    UNION ALL SELECT 'workshops', 'id'
    ORDER BY 1
  LOOP
    FOREACH r IN ARRAY ARRAY[a::text, b::text] LOOP
      EXECUTE format('SELECT count(*) FROM %I WHERE %I = %L', t.tbl, t.kc, r) INTO own;
      EXECUTE format('SELECT count(*) FROM %I WHERE %I <> %L', t.tbl, t.kc, r) INTO oth;
      BEGIN
        PERFORM set_config('app.workshop_id', r, true);
        SET LOCAL ROLE rls_tester;
        EXECUTE format('SELECT count(*) FROM %I WHERE %I <> %L', t.tbl, t.kc, r) INTO leak;
        EXECUTE format('SELECT count(*) FROM %I', t.tbl) INTO vis;
        RESET ROLE;
      EXCEPTION WHEN OTHERS THEN
        RESET ROLE; RAISE NOTICE 'FAIL | % : query error as tester: %', t.tbl, SQLERRM; fails := fails + 1; CONTINUE;
      END;
      tested := tested + 1;
      IF own = 0 AND oth = 0 THEN vac := vac + 1; RAISE NOTICE 'VACUOUS | % : table empty, nothing proven', t.tbl;
      ELSIF leak > 0 THEN RAISE NOTICE 'FAIL | % : LEAK - tester(ws=%) saw % foreign rows', t.tbl, left(r,8), leak; fails := fails + 1;
      ELSIF vis <> own THEN RAISE NOTICE 'FAIL | % : visible % but own rows % (ws=%) - policy mismatch (JWT claim vs app.workshop_id?)', t.tbl, vis, own, left(r,8); fails := fails + 1;
      ELSE RAISE NOTICE 'PASS | % : isolated (ws=% sees % own rows, 0 foreign)', t.tbl, left(r,8), own; END IF;
    END LOOP;
    BEGIN
      PERFORM set_config('app.workshop_id', '', true);
      SET LOCAL ROLE rls_tester;
      BEGIN EXECUTE format('SELECT count(*) FROM %I', t.tbl) INTO vis; EXCEPTION WHEN OTHERS THEN vis := 0; END;
      RESET ROLE;
      IF vis > 0 THEN RAISE NOTICE 'FAIL | % : % rows visible with NO workshop context', t.tbl, vis; fails := fails + 1; END IF;
    EXCEPTION WHEN OTHERS THEN RESET ROLE;
    END;
  END LOOP;
  RAISE NOTICE 'SUMMARY | behavioural: checks=% fails=% vacuous=%', tested, fails, vac;
END $$;
SQL
echo "=== done. FAIL or VACUOUS = RLS NOT VERIFIED for that table ==="
