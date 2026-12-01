#!/usr/bin/env bash
# Me & Mech baseline verification. REPORT ONLY - modifies nothing.
# Usage: bash scripts/baseline-verify.sh | tee baseline-report.txt
set -u
pass(){ echo "PASS      | $1"; }
fail(){ echo "FAIL      | $1"; }
run(){ local name="$1"; shift; if "$@" >/tmp/step.log 2>&1; then pass "$name"; else fail "$name"; tail -n 15 /tmp/step.log | sed 's/^/          > /'; fi; }

echo "=== Me & Mech baseline $(date '+%Y-%m-%d %H:%M IST') ==="
run "pnpm install"        pnpm install --frozen-lockfile
run "tsc --noEmit (all)"  pnpm -r exec tsc --noEmit
run "lint (all)"          pnpm -r lint
run "unit tests + coverage" pnpm -r test -- --coverage

echo "--- migrations ---"
ls apps/backend/**/migrations 2>/dev/null | head -50 || echo "NOT FOUND: locate migrations folder manually"
for n in 021 022 023; do
  ls $(git ls-files | grep -E "/${n}_") >/dev/null 2>&1 && pass "migration $n present" || fail "migration $n missing"
done
git ls-files | grep -E "013_create_referrals" >/dev/null && fail "legacy 013 referrals still present" || pass "legacy 013 referrals removed"

echo "--- policy greps (canonical: workshops, MM-, no service key in mobile) ---"
chk(){ # name pattern path ; PASS when zero matches
  local hits; hits=$(grep -rnE "$2" $3 --include=*.ts --include=*.tsx --include=*.sql 2>/dev/null | grep -v node_modules | head -5)
  [ -z "$hits" ] && pass "$1" || { fail "$1"; echo "$hits" | sed 's/^/          > /'; }; }
chk "no service-role key in mobile" "SERVICE_KEY|service_role" apps/mobile
chk "no console.log in backend src" "console\.log" apps/backend/src
chk "no 'mechanics' table refs"     "(FROM|JOIN|INTO|TABLE|from\()\s*['\"]?mechanics\b" apps packages
chk "no MX- referral prefix"        "['\"]MX-" apps packages
chk "no process.env outside config" "process\.env\." "apps/backend/src --exclude-dir=config"

echo "--- boot check ---"
(cd apps/backend && (pnpm start >/tmp/boot.log 2>&1 &) ; sleep 12)
curl -s -m 5 localhost:3000/health    && pass "GET /health"    || fail "GET /health"
curl -s -m 5 localhost:3000/health/db && pass "GET /health/db" || fail "GET /health/db"
pkill -f "node.*dist/server" 2>/dev/null
echo "=== done. Anything not PASS = NOT VERIFIED ==="
