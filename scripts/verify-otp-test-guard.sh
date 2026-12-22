#!/usr/bin/env bash
# Verifies the staging-only test-OTP guard in the BUILT config/env.js.
set -uo pipefail
ENV_JS="apps/backend/dist/config/env.js"
ENV_FILE="apps/backend/.env.test"
if [ ! -f "$ENV_JS" ]; then
  echo "dist இல்லை — build செய்கிறேன்"
  BUILD_LOG="$(mktemp)"
  if ! { npm run build --workspace=packages/shared && npm run build --workspace=apps/backend; } >"$BUILD_LOG" 2>&1; then
    echo "--- build பிழை (கடைசி 20 வரிகள்) ---"
    tail -20 "$BUILD_LOG"
  fi
fi
[ -f "$ENV_JS" ] || { echo "BLOCKED | $ENV_JS இல்லை (build தோல்வி)"; exit 2; }
[ -f "$ENV_FILE" ] || { echo "BLOCKED | $ENV_FILE இல்லை (make-test-env.sh)"; exit 2; }

STAGING="https://kqkuncbdsozrboheybia.supabase.co"
OTHER="https://abcdefghijklmnopqrst.supabase.co"
PASS=0; FAIL=0

boot_rc() {
  (
    set -a; . "$ENV_FILE"; set +a
    node -e "require('./$ENV_JS')" >/dev/null 2>&1
  )
  return $?
}

guard_rc() {
  (
    set -a; . "$ENV_FILE"; set +a
    unset OTP_TEST_MODE OTP_TEST_CODE OTP_TEST_PHONES SUPABASE_URL
    export "$@"
    node -e "require('./$ENV_JS')" >/dev/null 2>&1
  )
  return $?
}

check() { # name expect(boot|refuse) VAR=value...
  local name="$1" expect="$2"; shift 2
  guard_rc "$@"; local rc=$?
  if { [ "$expect" = boot ] && [ $rc -eq 0 ]; } || { [ "$expect" = refuse ] && [ $rc -ne 0 ]; }; then
    echo "PASS | $name"; PASS=$((PASS+1))
  else
    echo "FAIL | $name (rc=$rc, expected $expect)"; FAIL=$((FAIL+1))
  fi
}

# Safety: if the default config cannot even load, the test setup is broken, not the guard.
boot_rc || { echo "BLOCKED | env.js ஏற்ற முடியவில்லை (அடிப்படை config)"; exit 2; }

check "test mode off boots"                     boot   OTP_TEST_MODE=false SUPABASE_URL=$STAGING
check "test mode on, NON-staging DB refused"    refuse OTP_TEST_MODE=true OTP_TEST_CODE=482915 OTP_TEST_PHONES=9840012345 SUPABASE_URL=$OTHER
check "test mode on, staging DB boots"          boot   OTP_TEST_MODE=true OTP_TEST_CODE=482915 OTP_TEST_PHONES=9840012345 SUPABASE_URL=$STAGING
check "test mode on, missing code refused"      refuse OTP_TEST_MODE=true OTP_TEST_PHONES=9840012345 SUPABASE_URL=$STAGING
check "test mode on, guessable code refused"    refuse OTP_TEST_MODE=true OTP_TEST_CODE=123456 OTP_TEST_PHONES=9840012345 SUPABASE_URL=$STAGING
check "test mode on, no phone allowlist refused" refuse OTP_TEST_MODE=true OTP_TEST_CODE=482915 SUPABASE_URL=$STAGING

echo "SUMMARY | pass=$PASS fail=$FAIL"
[ "$FAIL" -eq 0 ]
