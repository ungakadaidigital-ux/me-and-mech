cat << 'EOF' > scripts/run-seed.sh
#!/usr/bin/env bash
set -a && [ -f apps/backend/.env.test ] && . apps/backend/.env.test && set +a
export SUPABASE_URL="${SUPABASE_URL:-https://example.supabase.co}"
export SUPABASE_ANON_KEY="${SUPABASE_ANON_KEY:-dummy-anon-key-1234567890123456}"
export SUPABASE_SERVICE_ROLE_KEY="${SUPABASE_SERVICE_ROLE_KEY:-dummy-service-role-key-1234567890}"
export DATABASE_URL="${TEST_DATABASE_URL:-postgresql://postgres:postgres@localhost:5432/postgres}"
export MSG91_AUTH_KEY="${MSG91_AUTH_KEY:-dummy-msg91-key-123456}"
export MSG91_TEMPLATE_ID="${MSG91_TEMPLATE_ID:-dummy-template-123}"
export JWT_SECRET="test-jwt-secret-key-with-more-than-32-characters-123456"
export WATI_API_ENDPOINT="${WATI_API_ENDPOINT:-https://live-server.wati.io}"
export WATI_API_KEY="${WATI_API_KEY:-dummy-wati-key-123456}"
export RAZORPAY_KEY_ID="${RAZORPAY_KEY_ID:-rzp_test_dummykey12345}"
export RAZORPAY_KEY_SECRET="${RAZORPAY_KEY_SECRET:-dummy-razorpay-secret-123456}"
export RAZORPAY_WEBHOOK_SECRET="${RAZORPAY_WEBHOOK_SECRET:-dummy-razorpay-webhook-123456}"
export SARVAM_API_KEY="${SARVAM_API_KEY:-dummy-sarvam-key-123456}"
export OPENAI_API_KEY="${OPENAI_API_KEY:-sk-dummy-openai-key-1234567890}"
export QSTASH_TOKEN="${QSTASH_TOKEN:-dummy-qstash-token-123456}"
export QSTASH_CURRENT_SIGNING_KEY="${QSTASH_CURRENT_SIGNING_KEY:-dummy-qstash-curr-123456}"
export QSTASH_NEXT_SIGNING_KEY="${QSTASH_NEXT_SIGNING_KEY:-dummy-qstash-next-123456}"
export FIREBASE_SERVICE_ACCOUNT_JSON="${FIREBASE_SERVICE_ACCOUNT_JSON:-{\"type\":\"service_account\"}}"
export ENCRYPTION_KEY="${ENCRYPTION_KEY:-0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef}"
npm --prefix apps/backend run seed
EOF
chmod +x scripts/run-seed.sh
