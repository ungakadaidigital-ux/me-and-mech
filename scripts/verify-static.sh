#!/usr/bin/env bash
# Me & Mech - verification (tests, migrations, canonical greps, build+boot).
# REPORT ONLY: modifies no tracked file. Run from repo root.
# Usage: bash scripts/verify-static.sh | tee apps/backend/verify-report.txt
set -u
cd "$(dirname "$0")/.."
pass(){ echo "PASS | $1"; }
fail(){ echo "FAIL | $1"; }
info(){ echo "INFO | $1"; }

echo "=== Me & Mech verify $(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M IST') ==="

ENVF=apps/backend/.env.test
if [ -f "$ENVF" ]; then set -a; . "$ENVF"; set +a; info "loaded $ENVF (dummy values)"
else info "no $ENVF -> run: bash scripts/make-test-env.sh"; fi

echo "--- 0. Backend unit tests ---"
if npm test --workspace=@me-and-mech/backend >/tmp/test.log 2>&1; then
  pass "backend tests"; grep -E "Test Files|Tests " /tmp/test.log | sed 's/^/     /'
else fail "backend tests"; tail -n 20 /tmp/test.log | sed 's/^/     > /'; fi

echo "--- 1. Migrations ---"
info "migration files: $(git ls-files | grep -cE 'migrations/[0-9]{3}_.*\.sql$')"
for n in 021 022 023; do
  git ls-files | grep -qE "migrations/${n}_.*\.sql$" && pass "migration $n present" || fail "migration $n missing"
done
git ls-files | grep -qE "013_create_referrals" && fail "legacy 013 referrals present" || pass "legacy 013 referrals removed"

echo "--- 2. Migrations apply to real Postgres ---"
if [ -n "${TEST_DATABASE_URL:-}" ] && command -v psql >/dev/null; then
  EXIST=$(psql "$TEST_DATABASE_URL" -Atc "select to_regclass('public.workshops') is not null" 2>/dev/null)
  if [ "$EXIST" = "t" ] && [ "${RESET_SCHEMA:-0}" != "1" ]; then
    info "migrations already applied - SKIPPED. Fresh DB: docker compose down -v && docker compose up -d db"
    info "(RESET_SCHEMA=1 drops schema public, which also strips Supabase default grants)"
    SKIPMIG=1
  else
    [ "${RESET_SCHEMA:-0}" = "1" ] && psql "$TEST_DATABASE_URL" -qc "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;" >/dev/null 2>&1
    SKIPMIG=0
  fi
  OK=0; BAD=0
  for f in $( [ "${SKIPMIG:-0}" = "1" ] && echo "" || git ls-files | grep -E 'migrations/[0-9]{3}_.*\.sql$' | sort ); do
    if psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$f" >/tmp/mig.log 2>&1; then OK=$((OK+1))
    else BAD=$((BAD+1)); fail "migration $f"; tail -n 5 /tmp/mig.log | sed 's/^/     > /'; fi
  done
  if [ "${SKIPMIG:-0}" = "1" ]; then info "apply step skipped (already applied)"
  else info "applied OK: $OK | failed: $BAD"; [ "$BAD" -eq 0 ] && pass "all migrations apply cleanly" || fail "see failures above"; fi
  info "tables and RLS flag:"
  psql "$TEST_DATABASE_URL" -Atc "select tablename||'  rls='||rowsecurity from pg_tables where schemaname='public' order by 1;" | sed 's/^/     /'
else info "SKIPPED (no TEST_DATABASE_URL/psql) - NOT VERIFIED"; fi

echo "--- 3. Canonical-decision greps (PASS = zero real hits) ---"
chk(){ # name pattern paths  (tests excluded; comment lines filtered)
  local hits; hits=$(grep -rnE "$2" $3 --include=*.ts --include=*.tsx --include=*.sql \
    --exclude=*.test.ts --exclude-dir=node_modules --exclude-dir=dist 2>/dev/null \
    | grep -vE '(//|--|\*).*('"$4"')' | head -5)
  [ -z "$hits" ] && pass "$1" || { fail "$1"; echo "$hits" | sed 's/^/     > /'; }; }
chk "no service-role key in mobile" "SERVICE_KEY|service_role" apps/mobile "SERVICE_KEY|service_role"
chk "no console.log in backend src" "console\.log" apps/backend/src "console\.log"
chk "no 'mechanics' table refs" "(FROM|JOIN|INTO|TABLE|from\()\s*['\"]?mechanics\b" "apps packages" "mechanics"
chk "no MX- referral prefix" "['\"]MX-" "apps packages" "MX-"
chk "no process.env outside config" "process\.env\." "apps/backend/src --exclude-dir=config" "process\.env"

echo "--- 4. Build + boot ---"
if (cd apps/backend && npm run build >/tmp/build.log 2>&1); then pass "backend build"
else fail "backend build"; tail -n 10 /tmp/build.log | sed 's/^/     > /'; fi
(cd apps/backend && (npm run start >/tmp/boot.log 2>&1 &); sleep 15)
curl -s -m 5 localhost:3000/health && echo && pass "GET /health" \
  || { fail "GET /health"; tail -n 12 /tmp/boot.log | sed 's/^/     > /'; }
curl -s -m 5 localhost:3000/health/db && echo && pass "GET /health/db" \
  || info "GET /health/db failed - expected with dummy Supabase keys; NOT VERIFIED until real staging keys"
pkill -f "dist/index.js" 2>/dev/null

echo "=== done. Anything not PASS = NOT VERIFIED ==="
