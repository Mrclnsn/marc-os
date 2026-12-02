#!/usr/bin/env bash
# Minimal catch-up scheduler.
# Every TICK seconds it checks each job: if it has not succeeded today and the
# current hour is past the job's hour, it runs. Failed jobs retry after RETRY_MIN.
# Geld privé in Marc OS: alleen de Firefly-cron en de bankimport. De back-up van Firefly maakt
# scripts/cron.sh backup op de VPS (versleuteld, naast die van Marc OS).
#
# State per job in /state:
#   <job>.ok    date (YYYY-MM-DD) of the last success
#   <job>.try   epoch of the last attempt
#   <job>.err   last error line (removed on success)
#   status.json samenvatting voor de app (Meldingen, Bank en import)

set -uo pipefail

STATE=${STATE:-/state}
JOBS=${JOBS:-/ops/jobs}
TICK=${TICK:-300}
RETRY_MIN=${RETRY_MIN:-60}
RESTORE_TEST_DAYS=${RESTORE_TEST_DAYS:-90}

mkdir -p "$STATE"

log() { printf '%s [scheduler] %s\n' "$(date '+%F %T')" "$*"; }

hour_now() { echo $((10#$(date +%H))); }

write_status() {
  local job ok err json msg try run
  json=$(jq -n --arg u "$(date -Iseconds)" '{updated: $u}')
  for job in firefly-cron import; do
    ok=$(cat "$STATE/$job.ok" 2>/dev/null || true)
    err=$(cat "$STATE/$job.err" 2>/dev/null || true)
    msg=$(cat "$STATE/$job.msg" 2>/dev/null || true)
    try=$(cat "$STATE/$job.try" 2>/dev/null || true)
    run=false; [ -f "$STATE/$job.running" ] && run=true
    [ -n "$try" ] && try=$(date -d "@$try" -Iseconds)
    json=$(jq --arg j "$job" --arg ok "$ok" --arg err "$err" --arg msg "$msg" --arg tried "$try" --argjson run "$run" \
      '.[$j] = {last_success: (if $ok == "" then null else $ok end),
                last_error:   (if $err == "" then null else $err end),
                last_message: (if $msg == "" then null else $msg end),
                last_try:     (if $tried == "" then null else $tried end),
                running:      $run}' <<<"$json")
  done
  printf '%s\n' "$json" > "$STATE/status.json.tmp" && mv "$STATE/status.json.tmp" "$STATE/status.json"
}

# run_job <name> <script> : run now, record result
run_job() {
  local name=$1 script=$2 output rc
  date +%s > "$STATE/$name.try"
  : > "$STATE/$name.running"
  write_status
  log "start $name"
  output=$(bash "$JOBS/$script" 2>&1); rc=$?
  printf '%s\n' "$output" | sed "s/^/  [$name] /"
  # Short summary for the app (e.g. "new transactions: 23, duplicates skipped: 61, ...").
  { printf '%s\n' "$output" | grep -m1 -E '^new transactions:' || printf '%s\n' "$output" | tail -n 1; } | cut -c1-200 > "$STATE/$name.msg"
  if [ $rc -eq 0 ]; then
    date +%F > "$STATE/$name.ok"
    rm -f "$STATE/$name.err"
    log "ok $name"
  else
    printf '%s exit %s: %s\n' "$(date '+%F %T')" "$rc" "$(printf '%s' "$output" | tail -n 1)" > "$STATE/$name.err"
    log "FAILED $name (exit $rc), retry in ${RETRY_MIN} min"
  fi
  rm -f "$STATE/$name.running"
  write_status
  return $rc
}

retry_wait_over() {
  local last
  last=$(cat "$STATE/$1.try" 2>/dev/null || echo 0)
  [ $(( $(date +%s) - last )) -ge $(( RETRY_MIN * 60 )) ]
}

# daily <name> <hour> <script>
daily() {
  local name=$1 hour=$2 script=$3
  [ "$(cat "$STATE/$name.ok" 2>/dev/null)" = "$(date +%F)" ] && return 0
  [ "$(hour_now)" -ge "$hour" ] || return 0
  retry_wait_over "$name" || return 0
  run_job "$name" "$script"
}

# every_days <name> <days> <script> : run when last success is older than <days>
every_days() {
  local name=$1 days=$2 script=$3 last age
  last=$(cat "$STATE/$name.ok" 2>/dev/null || echo 1970-01-01)
  age=$(( ( $(date +%s) - $(date -d "$last" +%s) ) / 86400 ))
  [ "$age" -ge "$days" ] || return 0
  retry_wait_over "$name" || return 0
  run_job "$name" "$script"
}

# Requests from the app: the backend writes a timestamp to data/app/requests/<job> (read-only here);
# a timestamp not seen before means "run now". Only the import can be requested.
REQUESTS=${REQUESTS:-/requests}
handle_requests() {
  local req seen
  [ -f "$REQUESTS/import" ] || return 0
  req=$(head -c 64 "$REQUESTS/import" | tr -cd '0-9TZ:.+-')
  seen=$(cat "$STATE/import.request-seen" 2>/dev/null || true)
  [ -n "$req" ] && [ "$req" != "$seen" ] || return 0
  printf '%s' "$req" > "$STATE/import.request-seen"
  log "import requested from the app ($req)"
  run_job import import.sh || true
}

if [ "${1:-}" = "run" ]; then
  # Manual: docker compose exec ops /ops/scheduler.sh run import
  case "${2:-}" in
    firefly-cron|import) run_job "$2" "$2.sh"; exit $? ;;
    *) echo "usage: scheduler.sh run firefly-cron|import" >&2; exit 2 ;;
  esac
fi

log "started (cron ${CRON_HOUR:-5}h, import ${IMPORT_HOUR:-6}h, TZ ${TZ:-UTC})"
rm -f "$STATE"/*.running # van een afgebroken run
write_status
while true; do
  daily firefly-cron "${CRON_HOUR:-5}" firefly-cron.sh
  daily import "${IMPORT_HOUR:-6}" import.sh
  # Between checks, look every 15 s for a request from the app ("Nu importeren").
  waited=0
  while [ "$waited" -lt "$TICK" ]; do
    handle_requests
    sleep 15
    waited=$((waited + 15))
  done
done
