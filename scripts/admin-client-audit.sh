#!/usr/bin/env bash
# Review aid (NOT a proof): modules that use the service-key (admin) client bypass RLS, so each
# database/storage call there must scope by workshop itself. This lists every .from(...) call in
# those files and flags the ones with no workshop_id / workshopId within the next 8 lines.
# Usage: bash scripts/admin-client-audit.sh | tee apps/backend/admin-audit-report.txt
set -u
cd "$(dirname "$0")/.."
SRC=apps/backend/src
FILES=$(grep -rl "admin-client" "$SRC" --include=*.ts | grep -v "db/admin-client.ts" | sort)
echo "=== admin-client audit $(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M IST') ==="
echo "INFO | files using the admin (service-key) client: $(echo "$FILES" | wc -l)"
for f in $FILES; do
  echo "--- ${f#apps/backend/}"
  awk -v F="$f" '
    { line[NR] = $0 }
    END {
      n = 0
      for (i = 1; i <= NR; i++) {
        if (line[i] ~ /\.storage[[:space:]]*\.from\(/ || line[i] ~ /\.storage$/) { kind = "storage" }
        else if (line[i] ~ /\.from\(/) { kind = "table" } else continue
        n++
        win = ""
        for (j = i; j <= i + 8 && j <= NR; j++) win = win line[j] "\n"
        name = line[i]; gsub(/^[[:space:]]+/, "", name); name = substr(name, 1, 70)
        if (win ~ /workshop_?[iI]d/) printf("  OK    | %s:%d  %s\n", "L", i, name)
        else if (kind == "storage") printf("  CHECK | L%d  storage call, verify the object path is prefixed by workshopId: %s\n", i, name)
        else printf("  FLAG  | L%d  no workshop_id within 8 lines: %s\n", i, name)
      }
      if (n == 0) print "  (no .from() calls found - uses repositories/other helpers; review manually)"
    }' "$f"
done
echo "=== FLAG/CHECK lines need a human decision: system-level (auth, onboarding, workers, audit) is expected; user-facing data (invoices, notifications, pdf, subscription) must be workshop-scoped ==="
