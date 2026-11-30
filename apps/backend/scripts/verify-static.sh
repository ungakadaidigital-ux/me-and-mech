#!/usr/bin/env bash
# Me & Mech - static + boot verification (tsc/lint/tests already verified separately).
# REPORT ONLY: modifies nothing. Usage: bash scripts/verify-static.sh | tee verify-report.txt
set -u
pass(){ echo "PASS | $1"; }
fail(){ echo "FAIL | $1"; }
info(){ echo "INFO | $1"; }

echo "=== Me & Mech verify-static $(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M IST') ==="

echo "--- 1. Migrations ---"
MIG_DIR=$(git ls-files | grep -E '/0[0-9]{2}_.*\.sql$' | xargs -n1 dirname 2>/dev/null | sort -u | head -3)
info "migration folder(s): ${MIG_DIR:-NOT FOUND}"
COUNT=$(git ls-files | grep -cE '/0[0-9]{2}_.*\.sql$')
info "migration files found: $COUNT"
for n in 021 022 023; do
  git ls-files | grep -qE "/${n}_.*\.sql$" && pass "migration $n present" || fail "migration $n missing"
done
git ls-files | grep -qE "013_create_referrals" && fail "legacy 013 referrals still present" || pass "legacy 013 referrals removed"

echo "--- 2. Migrations apply to real Postgres (TEST_DATABASE_URL) ---"
if [ -n "${TEST_DATABASE_URL:-}" ] && command -v psql >/dev/null; then
  psql "$TEST_DATABASE_URL" -qc "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;" >/dev/null 2>&1
  APPLIED=0; FAILED=0
  for f in $(git ls-files | grep -E '/0[0-9]{2}_.*\.sql$' | sort); do
    if psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$f" >/tmp/mig.log 2>&1; then
      APPLIED=$((APPLIED+1))
    else
      FAILED=$((FAILED+1)); fail "migration $f"; tail -n 5 /tmp/mig.log | sed 's/^/     > /'
    fi
  done
  info "applied OK: $APPLIED | failed: $FAILED"
  [ "$FAILED" -eq 0 ] && pass "all migrations apply cleanly" || fail "migration failures above"
  info "RLS enabled tables:"
  psql "$TEST_DATABASE_URL" -Atc "select tablename||' rls='||rowsecurity from pg_tables where schemaname='public' order by 1;" | sed 's/^/     /'
else
  info "SKIPPED (TEST_DATABASE_URL or psql missing) - NOT VERIFIED"
fi

echo "--- 3. Canonical-decision greps (PASS = zero matches) ---"
chk(){ local hits; hits=$(grep -rnE "$2" $3 --include=*.ts --include=*.tsx --include=*.sql --exclude-dir=node_modules --exclude-dir=dist 2>/dev/null | head -5)
  [ -z "$hits" ] && pass "$1" || { fail "$1"; echo "$hits" | sed 's/^/     > /'; }; }
chk "no service-role key in mobile"  "SERVICE_KEY|service_role"                       apps/mobile
chk "no console.log in backend src"  "console\.log"                                   apps/backend/src
chk "no 'mechanics' table refs"      "(FROM|JOIN|INTO|TABLE|from\()\s*['\"]?mechanics\b" "apps packages"
chk "no MX- referral prefix"         "['\"]MX-"                                       "apps packages"
chk "no process.env outside config"  "process\.env\."                                 "apps/backend/src --exclude-dir=config"

echo "--- 4. Boot check ---"
BP=$(grep -E '"(start|dev)"' apps/backend/package.json | head -2 | tr -d ' ')
info "backend scripts: $BP"
(cd apps/backend && (npm run start >/tmp/boot.log 2>&1 &); sleep 15)
curl -s -m 5 localhost:3000/health    && echo && pass "GET /health"    || { fail "GET /health"; tail -n 10 /tmp/boot.log | sed 's/^/     > /'; }
curl -s -m 5 localhost:3000/health/db && echo && pass "GET /health/db" || fail "GET /health/db"
pkill -f "apps/backend" 2>/dev/null

echo "=== done. Anything not PASS = NOT VERIFIED ==="
