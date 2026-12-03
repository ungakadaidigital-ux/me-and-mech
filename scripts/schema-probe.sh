#!/usr/bin/env bash
# Read-only: prints what an INSERT needs for the core tables (for writing a minimal RLS seed).
# Usage: bash scripts/schema-probe.sh [table ...] | tee apps/backend/schema-probe-report.txt
set -u
: "${TEST_DATABASE_URL:?set TEST_DATABASE_URL first}"
if [ "$#" -gt 0 ]; then T=$(printf "'%s'," "$@" | sed 's/,$//')
else T="'workshops','users','customers','vehicles','job_cards','invoices'"; fi
Q(){ psql "$TEST_DATABASE_URL" -X -At -c "$1"; }
echo "--- NOT NULL columns without default (must be supplied) ---"
Q "select table_name||'.'||column_name||'  '||udt_name from information_schema.columns where table_schema='public' and is_nullable='NO' and column_default is null and table_name in ($T) order by table_name, ordinal_position;"
echo "--- foreign keys ---"
Q "select conrelid::regclass||' -> '||pg_get_constraintdef(oid) from pg_constraint where contype='f' and connamespace='public'::regnamespace and conrelid::regclass::text in ($T);"
echo "--- check constraints ---"
Q "select conrelid::regclass||': '||left(pg_get_constraintdef(oid),140) from pg_constraint where contype='c' and connamespace='public'::regnamespace and conrelid::regclass::text in ($T);"
echo "--- triggers on these tables ---"
Q "select event_object_table||': '||trigger_name from information_schema.triggers where trigger_schema='public' and event_object_table in ($T) group by 1;"
