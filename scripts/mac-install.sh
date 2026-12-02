#!/bin/bash
# Eenmalig op de Mac:  bash scripts/mac-install.sh   (in de map marc-os)
# Zet een dagelijkse taak (07:15, of zodra de Mac daarna wakker wordt) die de versleutelde back-up
# van de VPS ophaalt, optioneel de Obsidian-map bijwerkt en optioneel de privéfinanciën uit Firefly doorstuurt.
# Alle instellingen en geheimen komen in één bestand: .env in deze map (in .gitignore, chmod 600).
# Opnieuw draaien past de instellingen aan; bestaande waarden blijven staan.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/mac-env.sh"
LABEL="nl.marclonsain.marc-os"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

# setenv SLEUTEL WAARDE: zet of vervang één regel in de .env, de rest blijft staan
setenv() {
  local tmp
  (umask 077; touch "$MAC_ENV")
  tmp=$(mktemp)
  grep -vE "^[[:space:]]*(export[[:space:]]+)?$1=" "$MAC_ENV" >"$tmp" || true
  printf '%s=%s\n' "$1" "$2" >>"$tmp"
  cat "$tmp" >"$MAC_ENV"; rm -f "$tmp"
  chmod 600 "$MAC_ENV"
}

echo "Marc OS op de Mac: dagelijkse back-up, Obsidian-export en privéfinanciën"
echo "Instellingen en geheimen: $MAC_ENV"
echo

# Oude losse bestanden overzetten naar de .env (cfg leest ~/.marc-os.conf nog als terugval)
for k in MARC_OS_URL MARC_OS_BACKUP_DIR MARC_OS_OBSIDIAN_DIR MARC_OS_KEEP_DAYS FIREFLY_URL FIREFLY_CA FIREFLY_FROM; do
  [[ -n "$(envget "$k")" ]] && continue
  v=$(oldconf "$k"); [[ -n "$v" ]] && setenv "$k" "$v"
done
[[ -z "$(envget MARC_OS_TOKEN)" && -s "$HOME/.marc-os-token" ]] && setenv MARC_OS_TOKEN "$(tr -d '[:space:]' <"$HOME/.marc-os-token")"
[[ -z "$(envget FIREFLY_TOKEN)" && -s "$HOME/.marc-os-firefly-token" ]] && setenv FIREFLY_TOKEN "$(tr -d '[:space:]' <"$HOME/.marc-os-firefly-token")"

if [[ -z "$(envget MARC_OS_TOKEN)" ]]; then
  echo "De MCP-token staat op de VPS in /opt/marc-os/.env (MCP_TOKEN=...),"
  echo "of in Marc OS onder Instellingen → Koppeling met Claude (het laatste deel van de URL)."
  read -rsp "Plak de token: " TOKEN; echo
  [[ ${#TOKEN} -ge 24 ]] || { echo "Dat lijkt geen token." >&2; exit 1; }
  setenv MARC_OS_TOKEN "$TOKEN"
  echo "Token bewaard in de .env"
fi
[[ -n "$(envget MARC_OS_URL)" ]] || setenv MARC_OS_URL "https://os.marclonsain.nl"

def_backup="$(cfg MARC_OS_BACKUP_DIR "$HOME/Backups/Marc OS")"
read -rp "Map voor de back-ups [$def_backup]: " b
b="${b:-$def_backup}"
def_obs="$(cfg MARC_OS_OBSIDIAN_DIR)"
read -rp "Obsidian-map (leeg = geen export naar de Mac) [$def_obs]: " o
o="${o:-$def_obs}"
o="${o/#\~/$HOME}"; b="${b/#\~/$HOME}"
setenv MARC_OS_BACKUP_DIR "$b"
setenv MARC_OS_OBSIDIAN_DIR "$o"
[[ -n "$(envget MARC_OS_KEEP_DAYS)" ]] || setenv MARC_OS_KEEP_DAYS 90

if [[ -z "$(envget FIREFLY_TOKEN)" ]]; then
  echo
  echo "Privéfinanciën (optioneel): maak in Firefly een token via Opties → Profiel → OAuth →"
  echo "Personal Access Tokens → Nieuw token (naam marc-os). Kan ook later met FIREFLY_TOKEN=... in de .env."
  # Een Firefly-token is langer dan de 1024 tekens die Terminal bij plakken doorlaat: daarom van het klembord
  read -rp "Kopieer de token naar het klembord en druk op Enter (s = overslaan): " ans
  if [[ "$ans" != "s" ]]; then
    FT=$(pbpaste 2>/dev/null | tr -d '[:space:]')
    if [[ ${#FT} -ge 40 ]]; then setenv FIREFLY_TOKEN "$FT" && echo "Firefly-token bewaard in de .env (${#FT} tekens)"
    else echo "Geen token op het klembord gevonden; later toevoegen kan met FIREFLY_TOKEN=... in de .env"; fi
  fi
fi

# Alles staat nu in de .env: de oude losse bestanden opruimen
for f in "$HOME/.marc-os.conf" "$HOME/.marc-os-token" "$HOME/.marc-os-firefly-token"; do
  [[ -f "$f" ]] && rm -f "$f" && echo "Opgeruimd: $f (staat nu in de .env)"
done

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs" "$b"
cat >"$PLIST" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$HERE/mac-daily.sh</string></array>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>7</integer><key>Minute</key><integer>15</integer></dict>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/marc-os.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/marc-os.log</string>
</dict>
</plist>
P
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
rm -f /tmp/marc-os-obsidian.log

echo
echo "Ingesteld: elke dag om 07:15 (of zodra de Mac daarna wakker wordt)."
echo "Nu één keer draaien..."
bash "$HERE/mac-daily.sh" && echo "Gelukt. Logboek: ~/Library/Logs/marc-os.log"
echo
echo "Let op: staat de Obsidian-map in Documenten, Bureaublad of iCloud Drive, geef dan /bin/bash"
echo "toegang tot schijf (Systeeminstellingen → Privacy en beveiliging → Volledige schijftoegang)."
echo "Stond er een oude crontab-regel voor obsidian-mac.sh? Haal die weg met: crontab -e"
