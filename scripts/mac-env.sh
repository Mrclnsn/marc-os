#!/bin/bash
# Gedeeld door de Mac-scripts: leest instellingen en geheimen uit één bestand, de .env in de map marc-os
# op de Mac (staat in .gitignore, alleen voor jou leesbaar). Voorbeeld met alle sleutels: scripts/mac.env.example.
# Per sleutel uitlezen in plaats van source, zodat tekens als | en & in een waarde niets uitvoeren.
# Oude losse bestanden (~/.marc-os.conf, ~/.marc-os-token, ~/.marc-os-firefly-token) werken nog als terugval;
# scripts/mac-install.sh zet ze over naar de .env en ruimt ze op.
MAC_ENV="${MARC_OS_ENV:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.env}"

if [[ -f "$MAC_ENV" ]]; then
  # Strenger dan 600 is prima, ruimer niet: dan rechtzetten
  perms=$(stat -f %Lp "$MAC_ENV" 2>/dev/null || stat -c %a "$MAC_ENV" 2>/dev/null || echo 600)
  [[ "$perms" == 600 || "$perms" == 400 ]] || chmod 600 "$MAC_ENV"
fi

# envget SLEUTEL: waarde uit de .env (laatste regel wint), zonder aanhalingstekens; leeg als hij er niet is
envget() {
  [[ -f "$MAC_ENV" ]] || return 0
  local v
  v=$(grep -E "^[[:space:]]*(export[[:space:]]+)?$1=" "$MAC_ENV" | tail -1 | sed -E "s/^[[:space:]]*(export[[:space:]]+)?$1=//; s/[[:space:]]+$//" || true)
  v="${v:-}"
  v="${v%\"}"; v="${v#\"}"; v="${v%\'}"; v="${v#\'}"
  printf '%s' "${v/#\~/$HOME}"
}

# Terugval: oude instellingen in ~/.marc-os.conf (zelfde sleutels), alleen als de .env de sleutel niet heeft
oldconf() { [[ -f "$HOME/.marc-os.conf" ]] && grep -E "^$1=" "$HOME/.marc-os.conf" | tail -1 | cut -d= -f2- | sed -E 's/^"//; s/"$//' || true; }
# cfg SLEUTEL [standaard]: omgeving > .env > ~/.marc-os.conf > standaard
cfg() {
  local v="${!1:-}"
  [[ -n "$v" ]] || v=$(envget "$1")
  [[ -n "$v" ]] || v=$(oldconf "$1")
  printf '%s' "${v:-${2:-}}"
}
