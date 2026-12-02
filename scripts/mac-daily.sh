#!/bin/bash
# Dagelijkse taak op de Mac (via launchd, zie scripts/mac-install.sh):
#  1. haalt de nieuwste versleutelde database-back-up op van de VPS (back-up buiten de VPS);
#  2. werkt optioneel de Obsidian-map bij;
#  3. stuurt optioneel de privéfinanciën uit het Huishoudboekje (Firefly) naar Marc OS (scripts/firefly-mac.sh).
# Instellingen en geheimen in de .env van de map marc-os (zie scripts/mac.env.example). Logboek: ~/Library/Logs/marc-os.log
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/mac-env.sh"
URL="$(cfg MARC_OS_URL https://os.marclonsain.nl)"
BACKUP_DIR="$(cfg MARC_OS_BACKUP_DIR "$HOME/Backups/Marc OS")"
OBSIDIAN_DIR="$(cfg MARC_OS_OBSIDIAN_DIR)"
KEEP_DAYS="$(cfg MARC_OS_KEEP_DAYS 90)"
TOKEN="$(cfg MARC_OS_TOKEN)"
[[ -n "$TOKEN" ]] || TOKEN="$(cat "$HOME/.marc-os-token" 2>/dev/null || true)"

log() { echo "$(date '+%F %T') $*"; }
fail() {
  log "MISLUKT: $*"
  osascript -e "display notification \"$*\" with title \"Marc OS back-up\"" >/dev/null 2>&1 || true
  exit 1
}
[[ -n "$TOKEN" ]] || fail "Geen MARC_OS_TOKEN in $MAC_ENV (draai scripts/mac-install.sh)"
mkdir -p "$BACKUP_DIR"

name=$(curl -fsS --retry 3 --retry-delay 20 -H "Authorization: Bearer $TOKEN" "$URL/api/export/backup?latest=1") || fail "VPS niet bereikbaar of geen back-up"
[[ "$name" =~ ^marcos-[0-9]{4}-[0-9]{2}-[0-9]{2}\.sql\.gz\.enc$ ]] || fail "Onverwachte naam: $name"

if [[ -f "$BACKUP_DIR/$name" ]]; then
  log "Back-up $name stond er al"
else
  tmp="$BACKUP_DIR/.download.tmp"
  curl -fsS --retry 3 --retry-delay 20 -H "Authorization: Bearer $TOKEN" "$URL/api/export/backup?file=$name" -o "$tmp" || { rm -f "$tmp"; fail "Download van $name mislukt"; }
  # Een met openssl versleuteld bestand begint met "Salted__"
  [[ "$(head -c 8 "$tmp")" == "Salted__" ]] || { rm -f "$tmp"; fail "$name is geen versleutelde back-up"; }
  mv "$tmp" "$BACKUP_DIR/$name"
  log "Back-up opgehaald: $name ($(du -h "$BACKUP_DIR/$name" | cut -f1))"
fi
find "$BACKUP_DIR" -maxdepth 1 -name 'marcos-*.sql.gz.enc' -mtime +"$KEEP_DAYS" -delete

# Geld privé (Firefly op de VPS): alleen als die back-up er is. Een fout hier stopt de rest niet.
if gname=$(curl -fsS --retry 2 --retry-delay 20 -H "Authorization: Bearer $TOKEN" "$URL/api/export/backup?latest=1&soort=geld" 2>/dev/null); then
  if [[ "$gname" =~ ^geld-[0-9]{4}-[0-9]{2}-[0-9]{2}\.tar\.gz\.enc$ && ! -f "$BACKUP_DIR/$gname" ]]; then
    tmp="$BACKUP_DIR/.download-geld.tmp"
    if curl -fsS --retry 3 --retry-delay 20 -H "Authorization: Bearer $TOKEN" "$URL/api/export/backup?file=$gname" -o "$tmp" && [[ "$(head -c 8 "$tmp")" == "Salted__" ]]; then
      mv "$tmp" "$BACKUP_DIR/$gname"
      log "Back-up Geld privé opgehaald: $gname ($(du -h "$BACKUP_DIR/$gname" | cut -f1))"
    else
      rm -f "$tmp"
      log "MISLUKT: back-up Geld privé $gname ophalen"
    fi
  fi
fi
find "$BACKUP_DIR" -maxdepth 1 -name 'geld-*.tar.gz.enc' -mtime +"$KEEP_DAYS" -delete

if [[ -n "$OBSIDIAN_DIR" ]]; then
  MARC_OS_URL="$URL" MARC_OS_TOKEN="$TOKEN" bash "$HERE/obsidian-mac.sh" "$OBSIDIAN_DIR" || fail "Obsidian-export mislukt"
fi

# Privéfinanciën (alleen als FIREFLY_TOKEN in de .env staat); een fout hier stopt de back-up niet
MARC_OS_URL="$URL" MARC_OS_TOKEN="$TOKEN" bash "$HERE/firefly-mac.sh" || osascript -e 'display notification "Privéfinanciën naar Marc OS mislukt, zie het logboek" with title "Marc OS"' >/dev/null 2>&1 || true
