#!/usr/bin/env bash
# Verifies the BUILT logger redacts auth headers, signatures and OTP/token fields.
set -uo pipefail
LOGGER_JS="apps/backend/dist/lib/logger.js"
ENV_FILE="apps/backend/.env.test"
if [ ! -f "$LOGGER_JS" ]; then
  echo "dist இல்லை — build செய்கிறேன்"
  BUILD_LOG="$(mktemp)"
  if ! { npm run build --workspace=packages/shared && npm run build --workspace=apps/backend; } >"$BUILD_LOG" 2>&1; then
    echo "--- build பிழை (கடைசி 20 வரிகள்) ---"
    tail -20 "$BUILD_LOG"
  fi
fi
[ -f "$LOGGER_JS" ] || { echo "BLOCKED | $LOGGER_JS இல்லை (build தோல்வி)"; exit 2; }
[ -f "$ENV_FILE" ] || { echo "BLOCKED | $ENV_FILE இல்லை (make-test-env.sh)"; exit 2; }

OUT=$(
  ( set -a; . "$ENV_FILE"; set +a
    node -e "
      const { logger } = require('./$LOGGER_JS');
      logger.info({
        req: {
          headers: {
            authorization: 'Bearer LEAKTEST_AUTH',
            cookie: 'sid=LEAKTEST_COOKIE',
            'x-internal-key': 'LEAKTEST_INTERNAL',
            'x-razorpay-signature': 'LEAKTEST_RZP',
            'upstash-signature': 'LEAKTEST_QSTASH',
            host: 'example.test'
          },
          body: { phone: '+919999900000', otp: 'LEAKTEST_OTP', refreshToken: 'LEAKTEST_REFRESH' }
        },
        res: { headers: { 'set-cookie': 'LEAKTEST_SETCOOKIE' } }
      }, 'redaction-probe');
    "
  ) 2>&1
)

echo "$OUT" | grep -q 'redaction-probe' || { echo "BLOCKED | logger எதுவும் அச்சிடவில்லை"; echo "$OUT" | tail -5; exit 2; }

LEAKS=$(echo "$OUT" | grep -oE 'LEAKTEST_[A-Z]+|9999900000' | sort -u | tr '\n' ' ')
if [ -n "$LEAKS" ]; then
  echo "FAIL | log-ல் கசிந்தவை: $LEAKS"
  echo "SUMMARY | leaks=$(echo "$LEAKS" | wc -w)"
  exit 1
fi
echo "PASS | auth/cookie/signature/otp/refreshToken அனைத்தும் redact ஆகின்றன"
echo "SUMMARY | leaks=0"
