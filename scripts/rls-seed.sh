#!/usr/bin/env bash
# Seeds 2 workshops (+ users, customers, vehicles, job_cards, invoices, and best-effort
# every other workshop-scoped table) so rls-check.sh can prove isolation.
# LOCAL TEST DB ONLY. It TRUNCATEs workshops CASCADE first (clean slate every run).
# Usage: bash scripts/rls-seed.sh
set -u
cd "$(dirname "$0")/.."
: "${TEST_DATABASE_URL:?TEST_DATABASE_URL not set}"
case "$TEST_DATABASE_URL" in
  *@db:*|*@localhost:*|*@127.0.0.1:*) ;;
  *) echo "ABORT: TEST_DATABASE_URL is not a local test DB"; exit 1;;
esac
echo "=== RLS seed $(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M IST') ==="
psql "$TEST_DATABASE_URL" -X -q -v ON_ERROR_STOP=1 2>&1 <<'SQL' | sed -E 's/^(psql:[^ ]+ )?NOTICE:  //'
TRUNCATE workshops CASCADE;

-- Inserts one row; fills every NOT NULL no-default column automatically
-- (FK -> existing parent row of same workshop, enum -> first label, text -> unique seed_*, number -> 100 ...)
CREATE FUNCTION pg_temp.ins(tbl text, vals jsonb) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  rel regclass := ('public.' || quote_ident(tbl))::regclass;
  c record; merged jsonb := vals; v jsonb; fk text; cols text; rid uuid; has_id boolean;
  wk text := COALESCE(vals->>'workshop_id', vals->>'referrer_workshop_id');
BEGIN
  FOR c IN
    SELECT a.attname::text AS col, t.typname::text AS typ, t.typtype::text AS ttype, a.atttypid AS typoid, a.atttypmod AS typmod
    FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid
    WHERE a.attrelid = rel AND a.attnum > 0 AND NOT a.attisdropped
      AND a.attnotnull AND NOT a.atthasdef AND a.attidentity = '' AND a.attgenerated = ''
    ORDER BY a.attnum
  LOOP
    CONTINUE WHEN merged ? c.col;
    fk := NULL;
    SELECT confrelid::regclass::text INTO fk FROM pg_constraint
      WHERE contype = 'f' AND conrelid = rel AND array_length(conkey, 1) = 1
        AND conkey[1] = (SELECT attnum FROM pg_attribute WHERE attrelid = rel AND attname = c.col)
      LIMIT 1;
    v := NULL;
    IF fk IS NOT NULL THEN
      IF wk IS NOT NULL THEN
        BEGIN
          EXECUTE format('SELECT to_jsonb(id) FROM %s WHERE workshop_id = $1 LIMIT 1', fk)
            USING wk::uuid INTO v;
        EXCEPTION WHEN OTHERS THEN v := NULL; END;
      END IF;
      IF v IS NULL THEN
        BEGIN EXECUTE format('SELECT to_jsonb(id) FROM %s LIMIT 1', fk) INTO v;
        EXCEPTION WHEN OTHERS THEN v := NULL; END;
      END IF;
      IF v IS NULL THEN RAISE EXCEPTION 'no parent row for %.% -> %', tbl, c.col, fk; END IF;
    ELSIF c.ttype = 'e' THEN
      SELECT to_jsonb(enumlabel::text) INTO v FROM pg_enum WHERE enumtypid = c.typoid ORDER BY enumsortorder LIMIT 1;
    ELSIF c.typ = 'uuid' THEN v := to_jsonb(gen_random_uuid());
    ELSIF c.typ IN ('text', 'varchar', 'bpchar') THEN
      IF c.typ <> 'text' AND c.typmod > 4 AND c.typmod - 4 < 16 THEN
        v := to_jsonb(upper(substr(md5(random()::text), 1, c.typmod - 4)));   -- short varchar(n): random, fits
      ELSIF c.typ <> 'text' AND c.typmod > 4 THEN
        v := to_jsonb(left('seed_' || c.col || '_' || substr(md5(random()::text), 1, 6), c.typmod - 4));
      ELSE v := to_jsonb('seed_' || c.col || '_' || substr(md5(random()::text), 1, 6));
      END IF;
    ELSIF c.typ IN ('int2', 'int4', 'int8', 'numeric', 'float4', 'float8') THEN v := to_jsonb(100);
    ELSIF c.typ = 'bool' THEN v := to_jsonb(false);
    ELSIF c.typ IN ('timestamptz', 'timestamp') THEN v := to_jsonb(now());
    ELSIF c.typ = 'date' THEN v := to_jsonb(current_date);
    ELSIF c.typ IN ('jsonb', 'json') THEN v := '{}'::jsonb;
    ELSE RAISE EXCEPTION 'cannot auto-fill %.% (type %)', tbl, c.col, c.typ;
    END IF;
    merged := merged || jsonb_build_object(c.col, v);
  END LOOP;

  SELECT string_agg(quote_ident(k), ',') INTO cols FROM jsonb_object_keys(merged) AS k;
  SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = rel AND attname = 'id' AND NOT attisdropped) INTO has_id;
  IF has_id THEN
    EXECUTE format('INSERT INTO public.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I, $1) RETURNING id', tbl, cols)
      USING merged INTO rid;
  ELSE
    EXECUTE format('INSERT INTO public.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I, $1)', tbl, cols)
      USING merged;
  END IF;
  RETURN rid;
END $f$;

CREATE FUNCTION pg_temp.try_ins(tbl text, vals jsonb) RETURNS uuid
LANGUAGE plpgsql AS $g$
BEGIN
  RETURN pg_temp.ins(tbl, vals);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'SKIP | % : % (%)', tbl, SQLERRM, SQLSTATE;
  RETURN NULL;
END $g$;

DO $$
DECLARE
  w uuid[] := ARRAY[]::uuid[]; i int; wid uuid; uid uuid; t record; pass int; n bigint; e1 uuid; e2 uuid;
BEGIN
  -- core chain, one per workshop (3: the third is a non-party for referral tests)
  FOR i IN 1..3 LOOP
    wid := pg_temp.ins('workshops', jsonb_build_object(
      'phone', '98765000' || i || '0', 'shop_name', 'RLSSEED Workshop ' || i,
      'owner_name', 'Seed Owner ' || i, 'city', 'Chennai', 'invoice_prefix', 'RS' || i));
    w := w || wid;

    uid := gen_random_uuid();
    BEGIN INSERT INTO auth.users (id) VALUES (uid); EXCEPTION WHEN OTHERS THEN NULL; END;  -- in case users.id references auth.users
    PERFORM pg_temp.ins('users', jsonb_build_object('id', uid, 'workshop_id', wid,
      'phone', '9876501' || i || '00', 'name', 'Seed User ' || i));

    PERFORM pg_temp.ins('customers', jsonb_build_object('workshop_id', wid,
      'phone', '9876502' || i || '00', 'name', 'Seed Customer ' || i));
    PERFORM pg_temp.ins('vehicles', jsonb_build_object('workshop_id', wid,
      'vehicle_number', 'TN09AB100' || i));
    PERFORM pg_temp.ins('job_cards', jsonb_build_object('workshop_id', wid));
    PERFORM pg_temp.ins('invoices',  jsonb_build_object('workshop_id', wid));
    RAISE NOTICE 'OK | workshop % seeded (core chain)', i;
  END LOOP;

  -- referral chain: a code per workshop; entries ws1->ws2 and ws2->ws3 (pending); rewards for the two referrers
  FOR i IN 1..3 LOOP
    PERFORM pg_temp.try_ins('referral_codes', jsonb_build_object('workshop_id', w[i], 'code', 'MM-RLS00' || i));
  END LOOP;
  e1 := pg_temp.try_ins('referral_entries', jsonb_build_object('referrer_workshop_id', w[1], 'referee_workshop_id', w[2], 'status', 'pending'));
  e2 := pg_temp.try_ins('referral_entries', jsonb_build_object('referrer_workshop_id', w[2], 'referee_workshop_id', w[3], 'status', 'pending'));
  PERFORM pg_temp.try_ins('reward_transactions', jsonb_build_object('workshop_id', w[1], 'referral_entry_id', e1));
  PERFORM pg_temp.try_ins('reward_transactions', jsonb_build_object('workshop_id', w[2], 'referral_entry_id', e2));

  -- best effort: every other workshop-scoped table (2 passes so parents exist first)
  FOR pass IN 1..2 LOOP
    FOR t IN
      SELECT c.table_name::text AS tbl FROM information_schema.columns c
      WHERE c.table_schema = 'public' AND c.column_name = 'workshop_id'
        AND c.table_name NOT IN ('workshops', 'users', 'customers', 'vehicles', 'job_cards', 'invoices')
        AND c.table_name IN (SELECT tablename FROM pg_tables WHERE schemaname = 'public')
      ORDER BY 1
    LOOP
      FOR i IN 1..3 LOOP
        EXECUTE format('SELECT count(*) FROM public.%I WHERE workshop_id = $1', t.tbl) USING w[i] INTO n;
        CONTINUE WHEN n > 0;
        BEGIN
          PERFORM pg_temp.ins(t.tbl, jsonb_build_object('workshop_id', w[i]));
        EXCEPTION WHEN OTHERS THEN
          IF pass = 2 THEN RAISE NOTICE 'SKIP | % (ws %): %', t.tbl, i, SQLERRM; END IF;
        END;
      END LOOP;
    END LOOP;
  END LOOP;
END $$;

SELECT 'COUNTS | workshops=' || (SELECT count(*) FROM workshops)
  || ' users=' || (SELECT count(*) FROM users)
  || ' customers=' || (SELECT count(*) FROM customers)
  || ' vehicles=' || (SELECT count(*) FROM vehicles)
  || ' job_cards=' || (SELECT count(*) FROM job_cards)
  || ' invoices=' || (SELECT count(*) FROM invoices)
  || ' referral_codes=' || (SELECT count(*) FROM referral_codes)
  || ' referral_entries=' || (SELECT count(*) FROM referral_entries)
  || ' reward_transactions=' || (SELECT count(*) FROM reward_transactions);
SQL
echo "=== done. If an ERROR appears above, send the screenshot (constraint name tells me what to adjust) ==="
