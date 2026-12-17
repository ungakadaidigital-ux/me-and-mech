#!/usr/bin/env bash
# Static check of the locked subscription rule (read-only workshops): lists every route in
# apps/backend/src/modules/*/*.routes.ts and whether subscriptionGuard is attached.
#  MUST be guarded: create job card, add customer, add vehicle, generate invoice, WhatsApp send, voice
#  MUST NOT be guarded: mark-paid, any GET, subscription/auth/referral routes, internal workers
# Usage: bash scripts/guard-audit.sh [--strict]    (--strict exits 1 on MISSING_GUARD / FORBIDDEN_GUARD)
set -u
cd "$(dirname "$0")/.."
python3 - "$@" <<'PY'
import glob, re, sys

strict = '--strict' in sys.argv
MUST_GUARD = [r'^POST /jobs$', r'^POST /customers$', r'^POST /vehicles$',
              r'^POST /jobs/:\w+/invoice$', r'^POST /invoices/:\w+/send-whatsapp$', r'^POST /voice/']
MUST_NOT = [r'mark-paid', r'^GET ', r'/subscription', r'/auth/', r'/referral', r'^POST /internal']

route_re = re.compile(r'\b\w*[Rr]outer\.(get|post|patch|put|delete)\s*\(')
rows, missing, forbidden = [], 0, 0
for f in sorted(glob.glob('apps/backend/src/modules/*/*.routes.ts')):
    text = open(f, encoding='utf-8').read()
    text = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
    text = re.sub(r'(?m)^\s*//.*$|\s//[^\n]*$', '', text)
    for m in route_re.finditer(text):
        depth, i = 1, m.end()
        while i < len(text) and depth:
            depth += {'(': 1, ')': -1}.get(text[i], 0)
            i += 1
        block = text[m.end():i]
        p = re.search(r"['\"`]([^'\"`]+)['\"`]", block)
        if not p:
            continue
        key = f"{m.group(1).upper()} {p.group(1)}"
        guarded = 'subscriptionGuard' in block
        status = 'ok'
        if guarded and any(re.search(r, key) for r in MUST_NOT):
            status = 'FORBIDDEN_GUARD'; forbidden += 1
        elif not guarded and any(re.search(r, key) for r in MUST_GUARD):
            status = 'MISSING_GUARD'; missing += 1
        rows.append((f.split('/')[-2], key, guarded, status))

print(f"{'module':14} {'route':44} guard  result")
for mod, key, g, st in rows:
    print(f"{mod:14} {key:44} {'YES' if g else 'no ':5}  {st}")
notfound = [r for r in MUST_GUARD if not any(re.search(r, k) for _, k, _, _ in rows)]
for r in notfound:
    print(f"NOT_FOUND | no route matches the must-guard pattern {r} (renamed route? check by hand)")
print(f"SUMMARY | routes={len(rows)} guarded={sum(1 for r in rows if r[2])} missing_guard={missing} forbidden_guard={forbidden} not_found={len(notfound)}")
print("NOTE | unguarded POST/PATCH/DELETE routes not on the lists (for example PATCH /jobs/:id/status, POST /jobs/:id/items) stay writable in read_only: record that as a decision")
sys.exit(1 if strict and (missing or forbidden) else 0)
PY
