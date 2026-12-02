#!/usr/bin/env bash
# Haalt de Obsidian-export op van Marc OS (VPS) en zet hem in een map op de Mac.
# Alleen de mappen van Marc OS worden vervangen; .obsidian en eigen mappen blijven staan.
#
# Eenmalig: de MCP-token (staat in /opt/marc-os/.env op de VPS) als MARC_OS_TOKEN in de .env van de map
# marc-os op de Mac (zie scripts/mac.env.example; scripts/mac-install.sh doet dit voor je).
# Draaien:
#   bash scripts/obsidian-mac.sh "$HOME/Obsidian/Marc OS"
# Dagelijks samen met de back-up: bash scripts/mac-install.sh (vraagt naar de Obsidian-map).
set -euo pipefail
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/mac-env.sh"
URL="$(cfg MARC_OS_URL https://os.marclonsain.nl)"
DEST="${1:?Geef de map op, bijv. \"$HOME/Obsidian/Marc OS\"}"
TOKEN="$(cfg MARC_OS_TOKEN)"
[[ -n "$TOKEN" ]] || TOKEN="$(cat "$HOME/.marc-os-token" 2>/dev/null || true)"
[[ -n "$TOKEN" ]] || { echo "Geen token: zet MARC_OS_TOKEN in $MAC_ENV" >&2; exit 1; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
curl -fsS -H "Authorization: Bearer $TOKEN" "$URL/api/export/obsidian" -o "$TMP/export.zip"
unzip -q "$TMP/export.zip" -d "$TMP"
mkdir -p "$DEST"
for d in Notities Bronnen Klanten Projecten Reviews; do
  mkdir -p "$TMP/Marc OS/$d" "$DEST/$d"
  rsync -a --delete --include='*.md' --exclude='*' "$TMP/Marc OS/$d/" "$DEST/$d/"
done
cp "$TMP/Marc OS/Marc OS.md" "$DEST/"
echo "Obsidian-export bijgewerkt in $DEST ($(date '+%d-%m %H:%M'))"
