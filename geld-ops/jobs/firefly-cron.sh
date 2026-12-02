#!/usr/bin/env bash
# Firefly's daily cron: recurring transactions, auto-budgets, bill warnings.
set -euo pipefail
: "${STATIC_CRON_TOKEN:?STATIC_CRON_TOKEN not set}"

curl -fsS --max-time 300 "http://firefly:8080/api/v1/cron/${STATIC_CRON_TOKEN}" -o /tmp/cron.out
echo "firefly cron done ($(wc -c < /tmp/cron.out) bytes response)"
