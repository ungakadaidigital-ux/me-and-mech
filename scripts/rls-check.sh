#!/usr/bin/env bash
# PKG-010 RLS isolation check. LOCAL TEST DB ONLY.
# Policies resolve the workshop via auth_workshop_id() = users row of auth.uid()/JWT 'sub',
# so the behavioural test impersonates a seeded USER (JWT claims) under role 'authenticated'.
# Part A (structural, read-only) needs no seed. Part B needs: bash scripts/rls-seed.sh
# Usage: bash scripts/rls-check.sh | grep -v '^PASS' | tee apps/backend/rls-report.txt
set -u
cd "$(dirname "$0")/.."
: "${TEST_DATABASE_URL:?TEST_DATABASE_URL not set}"
case "$TEST_DATABASE_URL" in
  *@db:*|*@localhost:*|*@127.0.0.1:*) ;;
  *) if [ -n "${STAGING_REF:-}" ] && printf '%s' "$TEST_DATABASE_URL" | grep -q "$STAGING_REF"; then
       echo "INFO | running against STAGING project $STAGING_REF (read-only checks + rolled-back writes)"
     else
       echo "ABORT: not a local DB. For staging: export STAGING_REF=<staging project ref> (must appear in the URL)"; exit 1
     fi;;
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
val(){ psql "$TEST_DATABASE_URL" -X -Atc "$1" 2>/dev/null; }

echo "=== Me & Mech RLS check $(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M IST') ==="
ready
N=$(val "select count(*) from workshops"); N=${N:-ERR}
echo "INFO | workshops in DB: $N"
[ "$N" = "ERR" ] && { echo "ABORT: cannot read workshops - apply migrations first (verify-static.sh)"; exit 1; }

echo "--- A. structural (read-only) ---"
psql "$TEST_DATABASE_URL" -X -q 2>&1 <<'SQL' | clean
DO $$
DECLARE t record; fails int := 0; deny int := 0; n int := 0;
BEGIN
  FOR t IN
    SELECT c.relname AS tbl, c.relrowsecurity AS rls, c.relforcerowsecurity AS frc,
      (SELECT count(*) FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname) AS pol
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind='r' ORDER BY 1
  LOOP
    n := n + 1;
    IF NOT t.rls THEN RAISE NOTICE 'FAIL | % : RLS is OFF', t.tbl; fails := fails + 1;
    ELSIF t.pol = 0 THEN RAISE NOTICE 'INFO | % : RLS on, 0 policies = deny-all (service-role only). Confirm intentional', t.tbl; deny := deny + 1;
    ELSE RAISE NOTICE 'PASS | % : RLS on, % polic(ies), force=%', t.tbl, t.pol, t.frc; END IF;
  END LOOP;
  RAISE NOTICE 'SUMMARY | structural: tables=% rls_off=% deny_all=%', n, fails, deny;
END $$;
SQL

echo "--- distinct policy expressions ---"
psql "$TEST_DATABASE_URL" -X -At -c "select distinct regexp_replace(left(coalesce(qual,with_check,'-'),110),'\s+',' ','g') from pg_policies where schemaname='public';"

U=$(val "select count(*) from users"); U=${U:-0}
if [ "$N" -lt 2 ] || [ "$U" -lt 2 ]; then
  echo "NOT VERIFIED | behavioural isolation needs 2+ workshops AND 2+ users. Run: bash scripts/rls-seed.sh"
  echo "=== done ==="; exit 0
fi

echo "--- B. behavioural (JWT impersonation) ---"
ROLE=$(val "select case when exists (select 1 from pg_roles where rolname='authenticated') then 'authenticated' else 'rls_tester' end")
echo "INFO | test role: $ROLE"
if [ "$ROLE" = "rls_tester" ]; then
  one "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='rls_tester') THEN CREATE ROLE rls_tester NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF; END \$\$;" || exit 1
fi
# Read-only privilege audit. GRANT (DDL) crashed this Postgres image before, so never run it by default.
NEED=""
[ "$(val "select pg_has_role(current_user,'$ROLE','member')")" = "t" ] || NEED="$NEED role-membership"
[ "$(val "select has_schema_privilege('$ROLE','public','USAGE')")" = "t" ] || NEED="$NEED public-schema-usage"
AUTH_BAD=0
if [ "$(val "select count(*) from pg_namespace where nspname='auth'")" = "1" ] && \
   [ "$(val "select has_schema_privilege('$ROLE','auth','USAGE')")" != "t" ]; then AUTH_BAD=1; NEED="$NEED auth-schema-usage"; fi
MISSING=$(val "select tablename from pg_tables where schemaname='public' and exists (select 1 from pg_policies p where p.schemaname='public' and p.tablename=pg_tables.tablename) and not has_table_privilege('$ROLE','public.'||quote_ident(tablename),'SELECT')")
[ -n "$MISSING" ] && NEED="$NEED table-select($(echo "$MISSING" | wc -w)-tables)"
if [ -n "$NEED" ]; then
  echo "BLOCKED | role $ROLE lacks:$NEED"
  echo "     > Fixing this needs GRANT (DDL), which crashed this Postgres image before."
  echo "     > Preferred: fresh DB -> docker compose down -v && docker compose up -d db"
  echo "       then: bash scripts/verify-static.sh (migrations) + bash scripts/rls-seed.sh + this script."
  echo "       A fresh DB keeps Supabase's default grants, so no GRANT is needed."
  echo "     > Or try anyway (may crash+recover the DB): ALLOW_GRANTS=1 bash scripts/rls-check.sh"
  [ "${ALLOW_GRANTS:-0}" = "1" ] || { echo "=== stopped: behavioural check NOT VERIFIED ==="; exit 0; }
  case "$NEED" in *role-membership*) one "GRANT $ROLE TO CURRENT_USER" || exit 1;; esac
  case "$NEED" in *public-schema-usage*) one "GRANT USAGE ON SCHEMA public TO $ROLE" || exit 1;; esac
  [ "$AUTH_BAD" = "1" ] && { one "GRANT USAGE ON SCHEMA auth TO $ROLE" || exit 1; }
  for t in $MISSING; do
    one "GRANT SELECT ON TABLE public.\"$t\" TO $ROLE" || { echo "ABORT: grant failed at table $t"; exit 1; }
  done
fi

ready
{ echo "SET rls.testrole = '$ROLE';"; cat <<'SQL'
DO $$
DECLARE
  t record; a uuid; b uuid; r uuid; ruid uuid; role text := current_setting('rls.testrole');
  own bigint; oth bigint; leak bigint; vis bigint; pol int;
  fails int := 0; tested int := 0; vac int := 0;
BEGIN
  SELECT w.id INTO a FROM workshops w WHERE EXISTS (SELECT 1 FROM users u WHERE u.workshop_id = w.id) ORDER BY w.id LIMIT 1;
  SELECT w.id INTO b FROM workshops w WHERE EXISTS (SELECT 1 FROM users u WHERE u.workshop_id = w.id) ORDER BY w.id OFFSET 1 LIMIT 1;
  IF b IS NULL THEN RAISE NOTICE 'NOT VERIFIED | need 2 workshops that each have a user'; RETURN; END IF;

  FOR t IN
    SELECT table_name::text AS tbl, 'workshop_id'::text AS kc
    FROM information_schema.columns c
    WHERE c.table_schema='public' AND c.column_name='workshop_id'
      AND c.table_name IN (SELECT tablename FROM pg_tables WHERE schemaname='public')
    UNION ALL SELECT 'workshops', 'id'
    ORDER BY 1
  LOOP
    SELECT count(*) INTO pol FROM pg_policies WHERE schemaname='public' AND tablename=t.tbl;
    FOREACH r IN ARRAY ARRAY[a, b] LOOP
      SELECT id INTO ruid FROM users WHERE workshop_id = r LIMIT 1;
      EXECUTE format('SELECT count(*) FROM %I WHERE %I = %L', t.tbl, t.kc, r) INTO own;   -- as owner: true counts
      EXECUTE format('SELECT count(*) FROM %I WHERE %I <> %L', t.tbl, t.kc, r) INTO oth;
      BEGIN
        PERFORM set_config('request.jwt.claims', json_build_object('sub', ruid, 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.sub', ruid::text, true);
        EXECUTE format('SET LOCAL ROLE %I', role);
        EXECUTE format('SELECT count(*) FROM %I WHERE %I <> %L', t.tbl, t.kc, r) INTO leak;
        EXECUTE format('SELECT count(*) FROM %I', t.tbl) INTO vis;
        RESET ROLE;
      EXCEPTION WHEN OTHERS THEN
        RESET ROLE;
        IF SQLSTATE = '42501' AND pol = 0 THEN
          tested := tested + 1;
          RAISE NOTICE 'PASS | % : deny-all, access refused at privilege level (stricter than RLS)', t.tbl;
          CONTINUE;
        END IF;
        RAISE NOTICE 'FAIL | % : query error as % : %', t.tbl, role, SQLERRM; fails := fails + 1; CONTINUE;
      END;
      tested := tested + 1;
      IF pol = 0 THEN
        IF vis = 0 THEN RAISE NOTICE 'PASS | % : deny-all confirmed (0 visible)', t.tbl;
        ELSE RAISE NOTICE 'FAIL | % : no policies but % rows visible', t.tbl, vis; fails := fails + 1; END IF;
      ELSIF own = 0 AND oth = 0 THEN vac := vac + 1; RAISE NOTICE 'VACUOUS | % : table empty, nothing proven', t.tbl;
      ELSIF leak > 0 THEN RAISE NOTICE 'FAIL | % : LEAK - user of ws % saw % foreign rows', t.tbl, left(r::text,8), leak; fails := fails + 1;
      ELSIF vis <> own THEN RAISE NOTICE 'FAIL | % : visible % but own rows % (ws %) - policy/over-blocking', t.tbl, vis, own, left(r::text,8); fails := fails + 1;
      ELSE RAISE NOTICE 'PASS | % : isolated (ws % sees % own, 0 foreign)', t.tbl, left(r::text,8), own; END IF;
    END LOOP;

    -- no identity at all -> must see nothing (an error also counts as closed)
    BEGIN
      PERFORM set_config('request.jwt.claims', '', true);
      PERFORM set_config('request.jwt.claim.sub', '', true);
      EXECUTE format('SET LOCAL ROLE %I', role);
      BEGIN EXECUTE format('SELECT count(*) FROM %I', t.tbl) INTO vis; EXCEPTION WHEN OTHERS THEN vis := 0; END;
      RESET ROLE;
      IF vis > 0 THEN RAISE NOTICE 'FAIL | % : % rows visible with NO identity', t.tbl, vis; fails := fails + 1; END IF;
    EXCEPTION WHEN OTHERS THEN RESET ROLE;
    END;
  END LOOP;
  RAISE NOTICE 'SUMMARY | behavioural: checks=% fails=% vacuous=%', tested, fails, vac;
END $$;
SQL
} | psql "$TEST_DATABASE_URL" -X -q 2>&1 | clean
echo "--- B2. referral_entries visibility: referrer sees it, referee and everyone else must not ---"
{ echo "SET rls.testrole = '$ROLE';"; cat <<'SQL'
DO $$
DECLARE
  e record; x record; vis bigint; role text := current_setting('rls.testrole');
  fails int := 0; tested int := 0; incon int := 0;
BEGIN
  IF to_regclass('public.referral_entries') IS NULL THEN RAISE NOTICE 'INFO | referral_entries not found'; RETURN; END IF;
  FOR e IN SELECT id, referrer_workshop_id AS rr, referee_workshop_id AS re FROM referral_entries LOOP
    FOR x IN SELECT w.id AS wid, u.id AS uid FROM workshops w
             JOIN LATERAL (SELECT id FROM users WHERE workshop_id = w.id LIMIT 1) u ON true
    LOOP
      BEGIN
        PERFORM set_config('request.jwt.claims', json_build_object('sub', x.uid, 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.sub', x.uid::text, true);
        EXECUTE format('SET LOCAL ROLE %I', role);
        EXECUTE format('SELECT count(*) FROM referral_entries WHERE id = %L', e.id) INTO vis;
        RESET ROLE;
      EXCEPTION WHEN OTHERS THEN RESET ROLE; vis := -1;
      END;
      IF x.wid = e.rr THEN
        tested := tested + 1;
        IF vis = 1 THEN RAISE NOTICE 'PASS | entry %: referrer ws % sees its own entry', left(e.id::text, 8), left(x.wid::text, 8);
        ELSE fails := fails + 1; RAISE NOTICE 'FAIL | entry %: referrer cannot see its own entry (visible=%)', left(e.id::text, 8), vis; END IF;
      ELSIF x.wid = e.re THEN
        tested := tested + 1;   -- DECISION: referee must NOT see who referred them
        IF vis = 0 THEN RAISE NOTICE 'PASS | entry %: referee ws % cannot see it (referrer identity hidden, by decision)', left(e.id::text, 8), left(x.wid::text, 8);
        ELSIF vis < 0 THEN incon := incon + 1; RAISE NOTICE 'INCONCLUSIVE | entry %: query error for referee ws %', left(e.id::text, 8), left(x.wid::text, 8);
        ELSE fails := fails + 1; RAISE NOTICE 'FAIL | entry %: referee CAN see it - contradicts the privacy decision', left(e.id::text, 8); END IF;
      ELSE
        tested := tested + 1;
        IF vis = 0 THEN RAISE NOTICE 'PASS | entry %: non-party ws % sees nothing', left(e.id::text, 8), left(x.wid::text, 8);
        ELSIF vis < 0 THEN incon := incon + 1; RAISE NOTICE 'INCONCLUSIVE | entry %: query error for non-party ws %', left(e.id::text, 8), left(x.wid::text, 8);
        ELSE fails := fails + 1; RAISE NOTICE 'FAIL | entry %: LEAK - non-party ws % sees it', left(e.id::text, 8), left(x.wid::text, 8); END IF;
      END IF;
    END LOOP;
  END LOOP;
  RAISE NOTICE 'SUMMARY | referral parties: checks=% fails=% inconclusive=%', tested, fails, incon;
END $$;
SQL
} | psql "$TEST_DATABASE_URL" -X -q 2>&1 | clean

echo "--- B3. child tables scoped through a parent (no workshop_id column) ---"
{ echo "SET rls.testrole = '$ROLE';"; cat <<'SQL'
DO $$
DECLARE
  t record; a uuid; b uuid; r uuid; ruid uuid; role text := current_setting('rls.testrole');
  own bigint; tot bigint; vis bigint; pol int; fails int := 0; tested int := 0; vac int := 0;
BEGIN
  SELECT w.id INTO a FROM workshops w WHERE EXISTS (SELECT 1 FROM users u WHERE u.workshop_id = w.id) ORDER BY w.id LIMIT 1;
  SELECT w.id INTO b FROM workshops w WHERE EXISTS (SELECT 1 FROM users u WHERE u.workshop_id = w.id) ORDER BY w.id OFFSET 1 LIMIT 1;
  IF b IS NULL THEN RAISE NOTICE 'NOT VERIFIED | need 2 workshops with users'; RETURN; END IF;
  FOR t IN
    SELECT c.conrelid::regclass::text AS tbl, a.attname::text AS fkcol, c.confrelid::regclass::text AS parent
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace AND array_length(c.conkey, 1) = 1
      AND c.conrelid::regclass::text <> 'referral_entries'
      AND NOT EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'workshop_id' AND NOT x.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute y WHERE y.attrelid = c.confrelid AND y.attname = 'workshop_id' AND NOT y.attisdropped)
    ORDER BY 1
  LOOP
    SELECT count(*) INTO pol FROM pg_policies WHERE schemaname = 'public' AND tablename = t.tbl;
    EXECUTE format('SELECT count(*) FROM %s', t.tbl) INTO tot;
    FOREACH r IN ARRAY ARRAY[a, b] LOOP
      SELECT id INTO ruid FROM users WHERE workshop_id = r LIMIT 1;
      EXECUTE format('SELECT count(*) FROM %1$s c JOIN %2$s p ON p.id = c.%3$I WHERE p.workshop_id = %4$L', t.tbl, t.parent, t.fkcol, r) INTO own;
      BEGIN
        PERFORM set_config('request.jwt.claims', json_build_object('sub', ruid, 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.sub', ruid::text, true);
        EXECUTE format('SET LOCAL ROLE %I', role);
        EXECUTE format('SELECT count(*) FROM %s', t.tbl) INTO vis;
        RESET ROLE;
      EXCEPTION WHEN OTHERS THEN
        RESET ROLE;
        IF SQLSTATE = '42501' AND pol = 0 THEN tested := tested + 1; RAISE NOTICE 'PASS | % : deny-all, privilege refused', t.tbl; CONTINUE; END IF;
        RAISE NOTICE 'FAIL | % : query error as % : %', t.tbl, role, SQLERRM; fails := fails + 1; CONTINUE;
      END;
      tested := tested + 1;
      IF pol = 0 THEN
        IF vis = 0 THEN RAISE NOTICE 'PASS | % : deny-all confirmed', t.tbl;
        ELSE fails := fails + 1; RAISE NOTICE 'FAIL | % : no policies but % rows visible', t.tbl, vis; END IF;
      ELSIF tot = 0 THEN vac := vac + 1; RAISE NOTICE 'VACUOUS | % : table empty (parent=%), nothing proven', t.tbl, t.parent;
      ELSIF vis > own THEN fails := fails + 1; RAISE NOTICE 'FAIL | % : LEAK - ws % sees % foreign rows (via %.%)', t.tbl, left(r::text,8), vis - own, t.parent, t.fkcol;
      ELSIF vis < own THEN fails := fails + 1; RAISE NOTICE 'FAIL | % : visible % but own % (ws %) - over-blocking', t.tbl, vis, own, left(r::text,8);
      ELSE RAISE NOTICE 'PASS | % : isolated via %.% (ws % sees % own, 0 foreign)', t.tbl, t.parent, t.fkcol, left(r::text,8), own; END IF;
    END LOOP;
  END LOOP;
  RAISE NOTICE 'SUMMARY | child tables: checks=% fails=% vacuous=%', tested, fails, vac;
END $$;
SQL
} | psql "$TEST_DATABASE_URL" -X -q 2>&1 | clean

echo "--- C. cross-tenant WRITE attempts (user of ws A acting on ws B; rolled back) ---"
{ echo "BEGIN;"; echo "SET LOCAL rls.testrole = '$ROLE';"; cat <<'SQL'
DO $$
DECLARE
  tbl text; a uuid; b uuid; ruid uuid; role text := current_setting('rls.testrole');
  n bigint; j jsonb; fails int := 0; passed int := 0; incon int := 0; cols text;
  canI boolean; canU boolean; canD boolean;
BEGIN
  SELECT w.id INTO a FROM workshops w WHERE EXISTS (SELECT 1 FROM users u WHERE u.workshop_id = w.id) ORDER BY w.id LIMIT 1;
  SELECT w.id INTO b FROM workshops w WHERE EXISTS (SELECT 1 FROM users u WHERE u.workshop_id = w.id) ORDER BY w.id OFFSET 1 LIMIT 1;
  IF b IS NULL THEN RAISE NOTICE 'NOT VERIFIED | need 2 workshops with users'; RETURN; END IF;
  SELECT id INTO ruid FROM users WHERE workshop_id = a LIMIT 1;

  FOREACH tbl IN ARRAY ARRAY['customers','vehicles','job_cards','invoices'] LOOP
    canI := has_table_privilege(role, 'public.'||tbl, 'INSERT');
    canU := has_table_privilege(role, 'public.'||tbl, 'UPDATE');
    canD := has_table_privilege(role, 'public.'||tbl, 'DELETE');
    RAISE NOTICE 'INFO | % : role % privileges insert=% update=% delete=%', tbl, role, canI, canU, canD;
    EXECUTE format('SELECT to_jsonb(t) FROM %I t WHERE workshop_id = %L LIMIT 1', tbl, a) INTO j;
    j := j || jsonb_build_object('workshop_id', b, 'id', gen_random_uuid());
    SELECT string_agg(quote_ident(attname), ',' ORDER BY attnum) INTO cols FROM pg_attribute WHERE attrelid = ('public.' || quote_ident(tbl))::regclass AND attnum > 0 AND NOT attisdropped AND attgenerated = '' AND attidentity <> 'a';

    IF NOT canU THEN
      passed := passed + 1; RAISE NOTICE 'PASS | % : cross-tenant UPDATE impossible - privilege not granted to role', tbl;
    ELSE
    -- UPDATE ws B rows as user A -> must touch 0 rows (or be refused)
    BEGIN
      PERFORM set_config('request.jwt.claims', json_build_object('sub', ruid, 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', ruid::text, true);
      EXECUTE format('SET LOCAL ROLE %I', role);
      EXECUTE format('UPDATE %I SET workshop_id = workshop_id WHERE workshop_id = %L', tbl, b);
      GET DIAGNOSTICS n = ROW_COUNT;
      RESET ROLE;
      IF n = 0 THEN passed := passed + 1; RAISE NOTICE 'PASS | % : cross-tenant UPDATE touched 0 rows', tbl;
      ELSE fails := fails + 1; RAISE NOTICE 'FAIL | % : cross-tenant UPDATE changed % rows (WRITE LEAK)', tbl, n; END IF;
    EXCEPTION WHEN OTHERS THEN
      RESET ROLE;
      IF SQLSTATE = '42501' THEN passed := passed + 1; RAISE NOTICE 'PASS | % : cross-tenant UPDATE refused', tbl;
      ELSE incon := incon + 1; RAISE NOTICE 'INCONCLUSIVE | % UPDATE: % (%)', tbl, SQLERRM, SQLSTATE; END IF;
    END;
    END IF;

    IF NOT canD THEN
      passed := passed + 1; RAISE NOTICE 'PASS | % : cross-tenant DELETE impossible - privilege not granted to role', tbl;
    ELSE
    -- DELETE ws B rows as user A
    BEGIN
      PERFORM set_config('request.jwt.claims', json_build_object('sub', ruid, 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', ruid::text, true);
      EXECUTE format('SET LOCAL ROLE %I', role);
      EXECUTE format('DELETE FROM %I WHERE workshop_id = %L', tbl, b);
      GET DIAGNOSTICS n = ROW_COUNT;
      RESET ROLE;
      IF n = 0 THEN passed := passed + 1; RAISE NOTICE 'PASS | % : cross-tenant DELETE touched 0 rows', tbl;
      ELSE fails := fails + 1; RAISE NOTICE 'FAIL | % : cross-tenant DELETE removed % rows (WRITE LEAK)', tbl, n; END IF;
    EXCEPTION WHEN OTHERS THEN
      RESET ROLE;
      IF SQLSTATE = '42501' THEN passed := passed + 1; RAISE NOTICE 'PASS | % : cross-tenant DELETE refused', tbl;
      ELSE incon := incon + 1; RAISE NOTICE 'INCONCLUSIVE | % DELETE: % (%)', tbl, SQLERRM, SQLSTATE; END IF;
    END;
    END IF;

    IF NOT canI THEN
      passed := passed + 1; RAISE NOTICE 'PASS | % : cross-tenant INSERT impossible - privilege not granted to role', tbl;
    ELSE
    -- INSERT a row claiming ws B as user A -> RLS WITH CHECK must refuse
    BEGIN
      PERFORM set_config('request.jwt.claims', json_build_object('sub', ruid, 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', ruid::text, true);
      EXECUTE format('SET LOCAL ROLE %I', role);
      EXECUTE format('INSERT INTO %1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::%1$I, $1)', tbl, cols) USING j;
      RESET ROLE;
      fails := fails + 1; RAISE NOTICE 'FAIL | % : cross-tenant INSERT SUCCEEDED (WRITE LEAK)', tbl;
    EXCEPTION WHEN OTHERS THEN
      RESET ROLE;
      IF SQLSTATE = '42501' THEN passed := passed + 1; RAISE NOTICE 'PASS | % : cross-tenant INSERT refused by RLS', tbl;
      ELSE incon := incon + 1; RAISE NOTICE 'INCONCLUSIVE | % INSERT: % (%)', tbl, SQLERRM, SQLSTATE; END IF;
    END;
    END IF;

  END LOOP;
  RAISE NOTICE 'SUMMARY | writes: pass=% fail=% inconclusive=%', passed, fails, incon;
END $$;
SQL
echo "ROLLBACK;"; } | psql "$TEST_DATABASE_URL" -X -q 2>&1 | clean
echo "--- C2. child tables: cross-tenant WRITE attempts (user of ws A on ws B parents; rolled back) ---"
{ echo "BEGIN;"; echo "SET LOCAL rls.testrole = '$ROLE';"; cat <<'SQL'
DO $$
DECLARE
  t record; a uuid; b uuid; ruid uuid; pidA uuid; pidB uuid; role text := current_setting('rls.testrole');
  n bigint; j jsonb; fails int := 0; passed int := 0; incon int := 0; vac int := 0; canI boolean; canU boolean; canD boolean; cols text;
BEGIN
  SELECT w.id INTO a FROM workshops w WHERE EXISTS (SELECT 1 FROM users u WHERE u.workshop_id = w.id) ORDER BY w.id LIMIT 1;
  SELECT w.id INTO b FROM workshops w WHERE EXISTS (SELECT 1 FROM users u WHERE u.workshop_id = w.id) ORDER BY w.id OFFSET 1 LIMIT 1;
  IF b IS NULL THEN RAISE NOTICE 'NOT VERIFIED | need 2 workshops with users'; RETURN; END IF;
  SELECT id INTO ruid FROM users WHERE workshop_id = a LIMIT 1;
  FOR t IN
    SELECT c.conrelid::regclass::text AS tbl, a.attname::text AS fkcol, c.confrelid::regclass::text AS parent
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace AND array_length(c.conkey, 1) = 1
      AND c.conrelid::regclass::text <> 'referral_entries'
      AND NOT EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'workshop_id' AND NOT x.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute y WHERE y.attrelid = c.confrelid AND y.attname = 'workshop_id' AND NOT y.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.conrelid::regclass::text)
    ORDER BY 1
  LOOP
    canI := has_table_privilege(role, t.tbl, 'INSERT');
    canU := has_table_privilege(role, t.tbl, 'UPDATE');
    canD := has_table_privilege(role, t.tbl, 'DELETE');
    RAISE NOTICE 'INFO | % (via %.%): role % privileges insert=% update=% delete=%', t.tbl, t.parent, t.fkcol, role, canI, canU, canD;
    EXECUTE format('SELECT id FROM %s WHERE workshop_id = %L LIMIT 1', t.parent, a) INTO pidA;
    EXECUTE format('SELECT id FROM %s WHERE workshop_id = %L LIMIT 1', t.parent, b) INTO pidB;
    EXECUTE format('SELECT to_jsonb(c) FROM %s c WHERE %I = %L LIMIT 1', t.tbl, t.fkcol, pidA) INTO j;
    IF pidA IS NULL OR pidB IS NULL OR j IS NULL THEN vac := vac + 1; RAISE NOTICE 'VACUOUS | % : no seeded rows for ws A/B parents', t.tbl; CONTINUE; END IF;
    j := j || jsonb_build_object(t.fkcol, pidB, 'id', gen_random_uuid());
    SELECT string_agg(quote_ident(attname), ',' ORDER BY attnum) INTO cols FROM pg_attribute WHERE attrelid = t.tbl::regclass AND attnum > 0 AND NOT attisdropped AND attgenerated = '' AND attidentity <> 'a';

    IF NOT canU THEN passed := passed + 1; RAISE NOTICE 'PASS | % : cross-tenant UPDATE impossible - privilege not granted', t.tbl;
    ELSE
      BEGIN
        PERFORM set_config('request.jwt.claims', json_build_object('sub', ruid, 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.sub', ruid::text, true);
        EXECUTE format('SET LOCAL ROLE %I', role);
        EXECUTE format('UPDATE %s SET %I = %I WHERE %I = %L', t.tbl, t.fkcol, t.fkcol, t.fkcol, pidB);
        GET DIAGNOSTICS n = ROW_COUNT;
        RESET ROLE;
        IF n = 0 THEN passed := passed + 1; RAISE NOTICE 'PASS | % : cross-tenant UPDATE touched 0 rows', t.tbl;
        ELSE fails := fails + 1; RAISE NOTICE 'FAIL | % : cross-tenant UPDATE changed % rows (WRITE LEAK)', t.tbl, n; END IF;
      EXCEPTION WHEN OTHERS THEN
        RESET ROLE;
        IF SQLSTATE = '42501' THEN passed := passed + 1; RAISE NOTICE 'PASS | % : cross-tenant UPDATE refused', t.tbl;
        ELSE incon := incon + 1; RAISE NOTICE 'INCONCLUSIVE | % UPDATE: % (%)', t.tbl, SQLERRM, SQLSTATE; END IF;
      END;
    END IF;

    IF NOT canD THEN passed := passed + 1; RAISE NOTICE 'PASS | % : cross-tenant DELETE impossible - privilege not granted', t.tbl;
    ELSE
      BEGIN
        PERFORM set_config('request.jwt.claims', json_build_object('sub', ruid, 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.sub', ruid::text, true);
        EXECUTE format('SET LOCAL ROLE %I', role);
        EXECUTE format('DELETE FROM %s WHERE %I = %L', t.tbl, t.fkcol, pidB);
        GET DIAGNOSTICS n = ROW_COUNT;
        RESET ROLE;
        IF n = 0 THEN passed := passed + 1; RAISE NOTICE 'PASS | % : cross-tenant DELETE touched 0 rows', t.tbl;
        ELSE fails := fails + 1; RAISE NOTICE 'FAIL | % : cross-tenant DELETE removed % rows (WRITE LEAK)', t.tbl, n; END IF;
      EXCEPTION WHEN OTHERS THEN
        RESET ROLE;
        IF SQLSTATE = '42501' THEN passed := passed + 1; RAISE NOTICE 'PASS | % : cross-tenant DELETE refused', t.tbl;
        ELSE incon := incon + 1; RAISE NOTICE 'INCONCLUSIVE | % DELETE: % (%)', t.tbl, SQLERRM, SQLSTATE; END IF;
      END;
    END IF;

    IF NOT canI THEN passed := passed + 1; RAISE NOTICE 'PASS | % : cross-tenant INSERT impossible - privilege not granted', t.tbl;
    ELSE
      BEGIN
        PERFORM set_config('request.jwt.claims', json_build_object('sub', ruid, 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.sub', ruid::text, true);
        EXECUTE format('SET LOCAL ROLE %I', role);
        EXECUTE format('INSERT INTO %1$s (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::%1$s, $1)', t.tbl, cols) USING j;
        RESET ROLE;
        fails := fails + 1; RAISE NOTICE 'FAIL | % : cross-tenant INSERT SUCCEEDED (WRITE LEAK)', t.tbl;
      EXCEPTION WHEN OTHERS THEN
        RESET ROLE;
        IF SQLSTATE = '42501' THEN passed := passed + 1; RAISE NOTICE 'PASS | % : cross-tenant INSERT refused by RLS', t.tbl;
        ELSE incon := incon + 1; RAISE NOTICE 'INCONCLUSIVE | % INSERT: % (%)', t.tbl, SQLERRM, SQLSTATE; END IF;
      END;
    END IF;
  END LOOP;
  RAISE NOTICE 'SUMMARY | child writes: pass=% fail=% inconclusive=% vacuous=%', passed, fails, incon, vac;
END $$;
SQL
echo "ROLLBACK;"; } | psql "$TEST_DATABASE_URL" -X -q 2>&1 | clean
echo "=== done. FAIL or VACUOUS = RLS NOT VERIFIED for that table ==="
