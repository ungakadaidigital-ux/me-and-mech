#!/usr/bin/env bash
# Seeds the STAGING Supabase project with apps/backend/scripts/seed.ts (the app's own seed).
# STAGING ONLY: refuses to run unless STAGING_SUPABASE_URL contains STAGING_REF.
# Needs Codespaces secrets: STAGING_SUPABASE_URL, STAGING_SUPABASE_ANON_KEY,
#   STAGING_SUPABASE_SERVICE_ROLE_KEY, STAGING_JWT_SECRET (and STAGING_DB_URL for the row-count check)
#   and:  export STAGING_REF=<staging project ref>
# Usage: bash scripts/seed-staging.sh
set -u
cd "$(dirname "$0")/.."
for v in STAGING_REF STAGING_SUPABASE_URL STAGING_SUPABASE_ANON_KEY STAGING_SUPABASE_SERVICE_ROLE_KEY STAGING_JWT_SECRET; do
  [ -n "${!v:-}" ] || { echo "ABORT: $v is not set"; exit 1; }
done
case "$STAGING_SUPABASE_URL" in *"$STAGING_REF"*) ;; *) echo "ABORT: STAGING_SUPABASE_URL does not contain STAGING_REF"; exit 1;; esac
[ -f apps/backend/scripts/seed.ts ] || { echo "ABORT: apps/backend/scripts/seed.ts not found (ls apps/backend/scripts)"; exit 1; }
[ -f apps/backend/.env.test ] || bash scripts/make-test-env.sh

set -a; . apps/backend/.env.test; set +a            # dummy values for everything not needed by the seed
export SUPABASE_URL="$STAGING_SUPABASE_URL" SUPABASE_ANON_KEY="$STAGING_SUPABASE_ANON_KEY"
export SUPABASE_SERVICE_ROLE_KEY="$STAGING_SUPABASE_SERVICE_ROLE_KEY" JWT_SECRET="$STAGING_JWT_SECRET"

echo "=== seeding STAGING project $STAGING_REF $(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M IST') ==="
(cd apps/backend && npx tsx scripts/seed.ts)
RC=$?
echo "=== seed exit code: $RC ==="

if [ -n "${STAGING_DB_URL:-}" ]; then
  echo "--- row counts after seed ---"
  psql "$STAGING_DB_URL" -X -Atc "select 'workshops='||(select count(*) from workshops)||' users='||(select count(*) from users)||' customers='||(select count(*) from customers)||' vehicles='||(select count(*) from vehicles)||' job_cards='||(select count(*) from job_cards)||' invoices='||(select count(*) from invoices)" 2>&1
fi
exit $RC
