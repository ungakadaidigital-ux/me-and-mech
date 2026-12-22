#!/usr/bin/env bash
# Generates apps/backend/.env.test with DUMMY values only (never real secrets).
# Reads key names from apps/backend/.env.example. Does NOT touch apps/backend/.env.
# Usage: bash scripts/make-test-env.sh
set -eu
cd "$(dirname "$0")/.."
EX=apps/backend/.env.example
SCHEMA=apps/backend/src/config/env.ts
OUT=apps/backend/.env.test
[ -f "$EX" ] || { echo "ABORT: $EX not found"; exit 1; }

# key list = keys in .env.example UNION keys declared in env.ts (example file can drift behind code)
KEYS=$( { grep -E '^[A-Z][A-Z0-9_]*=' "$EX" | cut -d= -f1
          [ -f "$SCHEMA" ] && grep -oE '^[[:space:]]*[A-Z][A-Z0-9_]+:' "$SCHEMA" | tr -d ' \t:'
        } | sort -u )

# safety: make sure test env + reports can never be committed
if ! git check-ignore -q "$OUT"; then
  printf '\n.env.test\n*-report.txt\n' >> .gitignore
  echo "NOTE: added .env.test and *-report.txt to .gitignore"
fi

rand(){ openssl rand -hex "$1"; }

firebase_json(){
  local pem; pem=$(openssl genrsa 2048 2>/dev/null | awk '{printf "%s\\n",$0}')
  printf '{"type":"service_account","project_id":"me-and-mech-test","private_key_id":"%s","private_key":"%s","client_email":"test@me-and-mech-test.iam.gserviceaccount.com","client_id":"123456789012345678901"}' "$(rand 8)" "$pem"
}

: > "$OUT"
N=0
for key in $KEYS; do
  case "$key" in
    NODE_ENV) val="test" ;;
    PORT) val="3000" ;;
    OTP_TEST_CODE) val="482915" ;;
    ENCRYPTION_KEY) val="$(rand 32)" ;;
    FIREBASE_SERVICE_ACCOUNT_JSON) val="$(firebase_json)" ;;
    *SENTRY_DSN*) val="https://abc123@o0.ingest.sentry.io/0" ;;
    SUPABASE_URL) val="https://testproject.supabase.co" ;;
    UPSTASH_REDIS_URL) val="https://example.upstash.io" ;;
    WATI_BASE_URL|WATI_API_ENDPOINT|*_ENDPOINT) val="https://live-server.wati.io" ;;
    RAZORPAY_KEY_ID) val="rzp_test_$(rand 7)" ;;
    *_ENDPOINT) val="https://example.com" ;;
    OPENAI_API_KEY) val="sk-test-$(rand 20)" ;;
    *_URL) val="https://example.com" ;;
    *) k=$(echo "$key" | tr '[:upper:]' '[:lower:]'); val="test_${k}_$(rand 12)" ;;
  esac
  printf "%s='%s'\n" "$key" "$val" >> "$OUT"
  N=$((N+1))
done

echo "OK: generated $N dummy keys -> $OUT (gitignored)"
echo "Next: bash scripts/verify-static.sh | tee apps/backend/verify-report.txt"
