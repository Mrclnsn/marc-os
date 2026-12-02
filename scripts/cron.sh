#!/usr/bin/env bash
# Vaste taken van Marc OS op de VPS. Wordt aangeroepen vanuit /etc/cron.d/marc-os (zie scripts/install-cron.sh).
#
#   bash scripts/cron.sh backup        versleutelde database-back-up (03:15), met Geld privé (Firefly) als dat draait; daarna controle
#   bash scripts/cron.sh second-brain  links, zoekindex en Obsidian-export bijwerken (03:45)
#   bash scripts/cron.sh morning       pushmelding ochtendoverzicht (werkdagen 07:30)
#   bash scripts/cron.sh deadlines     pushmelding deadlines (09:00)
#   bash scripts/cron.sh blocks        herinneringen bij dagritmeblokken (elke 5 minuten; logt alleen als er iets verstuurd is)
#   bash scripts/cron.sh prices        prijzen van de verlanglijst lezen, melding bij een flinke daling (06:40)
#   bash scripts/cron.sh groceries     prijzen van AH, Jumbo en Lidl ophalen voor de boodschappen (06:50)
#   bash scripts/cron.sh routines      vaste routines van Hermes starten die aan de beurt zijn (elke 5 minuten; logt alleen als er iets start)
#
# Logboek: /opt/marc-os/logs/cron.log. Mislukt de back-up of de export, dan volgt een systeemmelding op je telefoon.
set -uo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
JOB="${1:-}"
cd "$DIR" || exit 1
# shellcheck source=scripts/backup-check.sh
source scripts/backup-check.sh
mkdir -p logs backups obsidian
# .env niet "sourcen": agenda-links bevatten tekens als | en & die bash anders uitvoert
envget() { grep -E "^$1=" .env | tail -1 | cut -d= -f2-; }
MCP_TOKEN=$(envget MCP_TOKEN)
export BACKUP_PASSPHRASE="$(envget BACKUP_PASSPHRASE)"

log() { echo "$(date '+%F %T') [$JOB] $*" >>logs/cron.log; }

# Melding via de app (die kent de apparaten en sleutels). Faalt stil als de app niet draait.
notify() {
  docker compose exec -T app wget -qO- \
    --header "Authorization: Bearer $MCP_TOKEN" \
    --header "Content-Type: application/json" \
    --post-data "${2:-}" \
    "http://127.0.0.1:3000/api/notify/$1" 2>&1
}

fail() {
  log "MISLUKT: $1 ($2)"
  local payload
  payload=$(python3 -c 'import json,sys; print(json.dumps({"title": sys.argv[1], "body": sys.argv[2]}))' "$1" "$2")
  notify system "$payload" >/dev/null || log "Systeemmelding kon niet worden verstuurd (draait de app?)"
  exit 1
}

case "$JOB" in
  backup)
    [[ -n "${BACKUP_PASSPHRASE:-}" ]] || fail "Back-up mislukt" "BACKUP_PASSPHRASE ontbreekt in .env"
    day=$(date +%F)
    tmp="backups/.marcos-$day.tmp"
    out="backups/marcos-$day.sql.gz.enc"
    umask 022
    if ! docker compose exec -T db pg_dump -U marcos --no-owner marcos | gzip -9 |
      openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -salt -pass env:BACKUP_PASSPHRASE >"$tmp"; then
      rm -f "$tmp"
      fail "Back-up mislukt" "pg_dump of versleutelen ging fout, zie logs/cron.log op de VPS"
    fi
    # Controle: is het hele bestand te ontsleutelen en uit te pakken, en is het een echte dump?
    # (Niet "| head" in één pijplijn met pipefail: bij een dump groter dan 64 KB stopt head eerder
    #  en krijgt gunzip SIGPIPE, waardoor een goede back-up als mislukt telt.)
    if ! openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -pass env:BACKUP_PASSPHRASE <"$tmp" | gunzip -t 2>/dev/null; then
      rm -f "$tmp"
      fail "Back-up mislukt" "de versleutelde back-up was niet terug te lezen"
    fi
    header=$(set +o pipefail; openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -pass env:BACKUP_PASSPHRASE <"$tmp" 2>/dev/null | gunzip 2>/dev/null | head -c 4000)
    if ! grep -q "PostgreSQL database dump" <<<"$header"; then
      rm -f "$tmp"
      fail "Back-up mislukt" "de back-up is geen PostgreSQL-dump"
    fi
    mv "$tmp" "$out"
    chmod 644 "$out"
    # 30 dagen bewaren; ook oude onversleutelde dumps opruimen
    find backups -maxdepth 1 -name 'marcos-*.sql.gz*' -mtime +30 -delete
    find backups -maxdepth 1 -name 'marcos-*.sql.gz' -delete
    log "OK $out ($(du -h "$out" | cut -f1))"
    # Geld privé: Firefly-database, bijlagen en de map geld (importconfiguraties, sleutels) in één bestand
    if docker compose ps --status running --services | grep -qx firefly-db; then
      gwork=$(mktemp -d)
      gtmp="backups/.geld-$day.tmp"
      gout="backups/geld-$day.tar.gz.enc"
      if docker compose exec -T firefly-db sh -c 'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb-dump -u root --single-transaction --quick --routines --triggers --hex-blob --databases firefly' | gzip -9 >"$gwork/firefly.sql.gz" &&
        gzip_dump_ok "$gwork/firefly.sql.gz" "MariaDB dump" &&
        { ! docker compose ps --status running --services | grep -qx firefly ||
          docker compose exec -T firefly tar -C /var/www/html/storage -czf - upload >"$gwork/firefly-upload.tar.gz"; } &&
        tar -C geld --exclude=./ops -czf "$gwork/geld-map.tar.gz" . &&
        tar -C "$gwork" -cf - . | gzip -9 | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -salt -pass env:BACKUP_PASSPHRASE >"$gtmp" &&
        openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -pass env:BACKUP_PASSPHRASE <"$gtmp" | gunzip -t 2>/dev/null; then
        mv "$gtmp" "$gout"
        chmod 644 "$gout"
        find backups -maxdepth 1 -name 'geld-*.tar.gz.enc' -mtime +30 -delete
        log "OK $gout ($(du -h "$gout" | cut -f1))"
      else
        rm -f "$gtmp"
        # Niet stoppen: de back-up van Marc OS zelf is gelukt, en een update mag hier niet op vastlopen
        log "MISLUKT: Back-up Geld privé (dump van Firefly of versleutelen)"
        notify system '{"title":"Back-up Geld privé mislukt","body":"Dump van Firefly of versleutelen ging fout, zie logs/cron.log op de VPS"}' >/dev/null || true
      fi
      rm -rf "$gwork"
    fi
    log "controle: $(notify backupcheck)"
    ;;

  second-brain)
    if out=$(docker compose run --rm -T -v "$DIR/obsidian:/export" migrate npx tsx scripts/second-brain.ts nightly /export 2>&1); then
      log "OK $(echo "$out" | tr '\n' ' ')"
    else
      log "$out"
      fail "Nachtelijke export mislukt" "Links, zoekindex of Obsidian-export ging fout, zie logs/cron.log op de VPS"
    fi
    ;;

  morning | deadlines)
    log "$(notify "$JOB")"
    ;;

  blocks)
    out=$(notify blocks)
    # Elke 5 minuten: alleen loggen als er een melding was of iets misging
    if ! echo "$out" | grep -q '"messages":0'; then log "$out"; fi
    ;;

  prices)
    log "$(notify prices)"
    ;;

  groceries)
    log "$(notify groceries)"
    ;;

  routines)
    out=$(notify routines)
    # Elke 5 minuten: alleen loggen als er een routine start of het misgaat
    if ! echo "$out" | grep -q '"started":\[\]'; then log "$out"; fi
    ;;

  *)
    echo "Gebruik: bash scripts/cron.sh backup|second-brain|morning|deadlines|blocks|prices|groceries|routines" >&2
    exit 2
    ;;
esac
