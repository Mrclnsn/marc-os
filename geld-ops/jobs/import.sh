#!/usr/bin/env bash
# Daily bank import: asks the Data Importer to run every JSON import
# configuration in /import (data/importer on the host). One config per bank
# connection, saved from the importer UI (see docs/runbook-fase1.md).
#
# The /autoimport endpoint always answers 200 {"message":"Seems to have worked!"},
# so the result is determined from:
#   - the number of transactions in Firefly before and after (new transactions)
#   - the lines the importer appended to its daily log (shared volume, read-only)
# The secret is sent in the POST body, not the URL, so it stays out of access logs.
set -euo pipefail
: "${AUTO_IMPORT_SECRET:?AUTO_IMPORT_SECRET not set}"
: "${FIREFLY_III_ACCESS_TOKEN:?FIREFLY_III_ACCESS_TOKEN not set}"

LOGDIR=/importer-logs
# shellcheck source=geld-ops/jobs/import-reason.sh
source "$(dirname "${BASH_SOURCE[0]}")/import-reason.sh"

shopt -s nullglob
configs=(/backup-src/importer/*.json)
if [ ${#configs[@]} -eq 0 ]; then
  echo "no import configurations in data/importer yet - nothing to import"
  exit 1
fi
echo "configs: ${#configs[@]} ($(basename -a "${configs[@]}" | tr '\n' ' '))"

count_transactions() {
  curl -fsS --max-time 60 --retry 12 --retry-connrefused --retry-delay 5 \
    -H "Authorization: Bearer ${FIREFLY_III_ACCESS_TOKEN}" -H "Accept: application/vnd.api+json" \
    "http://firefly:8080/api/v1/transactions?limit=1" | jq -r '.meta.pagination.total'
}

log_file="$LOGDIR/data-import-$(date +%F).log"
offset=0
[ -f "$log_file" ] && offset=$(stat -c %s "$log_file")
before=$(count_transactions)

response=$(curl -sS --max-time 1800 --retry 12 --retry-connrefused --retry-delay 5 -w '\n%{http_code}' -X POST \
  --data-urlencode "directory=/import" \
  --data-urlencode "secret=${AUTO_IMPORT_SECRET}" \
  "http://importer:8080/autoimport")
code=$(tail -n 1 <<<"$response")
body=$(sed '$d' <<<"$response")

sleep 2
after=$(count_transactions)
new=$((after - before))

newlog=""
[ -f "$log_file" ] && newlog=$(tail -c +"$((offset + 1))" "$log_file")

dups=$(grep -c 'There is already a' <<<"$newlog" || true)
nothing=$(grep -c 'Downloaded nothing' <<<"$newlog" || true)
errors=$(grep -E 'production\.(ERROR|CRITICAL|ALERT|EMERGENCY)' <<<"$newlog" \
  | grep -Ev 'There is already a|Zero transactions|Too many errors in the data conversion|Exit code is (SUCCESS|GENERAL_ERROR)' || true)

echo "new transactions: $new, duplicates skipped: $dups, accounts without data: $nothing"

if [ "$code" != "200" ]; then
  import_reason "$code" "$newlog"
  exit 1
fi
if grep -Eqi 'secret' <<<"$body" && ! grep -q 'Seems to have worked' <<<"$body"; then
  echo "importer rejected the request: $(cut -c1-200 <<<"$body")"
  exit 1
fi
if grep -Eqi 'consent.{0,40}(expired|invalid)|session.{0,40}(expired|invalid)|EXPIRED|re-?authori|401 Unauthorized|403 Forbidden' <<<"$newlog$body"; then
  grep -Ei 'consent|session|expired|authori|401|403' <<<"$newlog" | head -n 3 | cut -c1-200
  echo "bank consent expired - koppel de bank opnieuw in Geld privé, Bank en import"
  exit 3
fi
if [ -n "$errors" ]; then
  echo "importer errors:"
  head -n 5 <<<"$errors" | cut -c1-200
  exit 1
fi
if [ ! -f "$log_file" ]; then
  echo "note: importer log not found at $log_file - result based on transaction count only"
fi
echo "import ok"
