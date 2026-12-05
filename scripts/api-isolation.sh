#!/usr/bin/env bash
# API-level tenant isolation test against STAGING. Starts the backend locally (pointed at staging),
# runs apps/backend/scripts/api-isolation.ts, stops the backend.
# Needs Codespaces secrets: STAGING_SUPABASE_URL, STAGING_SUPABASE_ANON_KEY,
#   STAGING_SUPABASE_SERVICE_ROLE_KEY, STAGING_JWT_SECRET   and:  export STAGING_REF=<staging project ref>
# Staging must already be seeded (seed.ts). This script never seeds and never touches production.
# Usage: bash scripts/api-isolation.sh | tee apps/backend/api-isolation-report.txt
set -u
cd "$(dirname "$0")/.."
for v in STAGING_REF STAGING_SUPABASE_URL STAGING_SUPABASE_ANON_KEY STAGING_SUPABASE_SERVICE_ROLE_KEY STAGING_JWT_SECRET; do
  [ -n "${!v:-}" ] || { echo "ABORT: $v is not set"; exit 1; }
done
case "$STAGING_SUPABASE_URL" in *"$STAGING_REF"*) ;; *) echo "ABORT: STAGING_SUPABASE_URL does not contain STAGING_REF"; exit 1;; esac

[ -f apps/backend/.env.test ] || bash scripts/make-test-env.sh
set -a; . apps/backend/.env.test; set +a            # dummy values for everything else (WhatsApp, Razorpay, ...)
export SUPABASE_URL="$STAGING_SUPABASE_URL" SUPABASE_ANON_KEY="$STAGING_SUPABASE_ANON_KEY"
export SUPABASE_SERVICE_ROLE_KEY="$STAGING_SUPABASE_SERVICE_ROLE_KEY" JWT_SECRET="$STAGING_JWT_SECRET"
export STAGING_REF

echo "=== API isolation $(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M IST') | staging ref: $STAGING_REF ==="
(cd apps/backend && npm run build >/tmp/api-build.log 2>&1) || { echo "FAIL | build"; tail -n 12 /tmp/api-build.log | sed 's/^/     > /'; exit 1; }
(cd apps/backend && (npm run start >/tmp/api-boot.log 2>&1 &))
for _ in $(seq 1 30); do curl -sf "localhost:${PORT:-3000}/health" >/dev/null && break; sleep 1; done
curl -sf "localhost:${PORT:-3000}/health" >/dev/null || {
  echo "ABORT: backend did not start"; tail -n 15 /tmp/api-boot.log | sed 's/^/     > /'; pkill -f "dist/index.js" 2>/dev/null; exit 1; }

(cd apps/backend && npx tsx scripts/api-isolation.ts)
RC=$?
pkill -f "dist/index.js" 2>/dev/null
echo "=== done (exit $RC). Only PASS is verified; FAIL = fix now; INCONCLUSIVE = nothing proven ==="
exit $RC
