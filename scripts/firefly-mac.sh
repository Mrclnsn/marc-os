#!/bin/bash
# Privéfinanciën naar Marc OS (fase 1 van het samenvoegen met het Huishoudboekje, 1 december).
# Draait op de Mac (vanuit mac-daily.sh): leest rekeningen en transacties uit Firefly III van het
# Huishoudboekje en stuurt de ruwe pagina's naar Marc OS. Alleen lezen in Firefly; schrijft niets terug.
#
# Nodig (eenmalig, door Marc), in de .env van de map marc-os op de Mac (zie scripts/mac.env.example):
#   - FIREFLY_TOKEN: in Firefly (https://firefly.localhost:8443) Opties → Profiel → OAuth →
#     Personal Access Tokens → Nieuw token, naam "marc-os". Zonder token slaat dit script stil over.
#   - Optioneel: FIREFLY_URL, FIREFLY_CA (standaard het Caddy-certificaat van het Huishoudboekje),
#     FIREFLY_FROM (begin van de eerste volledige synchronisatie, standaard 2026-10-01).
# Gebruik: bash scripts/firefly-mac.sh [--alles]   (--alles: vanaf FIREFLY_FROM in plaats van de laatste 45 dagen)
set -uo pipefail
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/mac-env.sh"
URL="$(cfg MARC_OS_URL https://os.marclonsain.nl)"
TOKEN="$(cfg MARC_OS_TOKEN)"
[[ -n "$TOKEN" ]] || TOKEN="$(cat "$HOME/.marc-os-token" 2>/dev/null || true)"
FF_URL="$(cfg FIREFLY_URL https://firefly.localhost:8443)"
FF_CA="$(cfg FIREFLY_CA "$HOME/Bookkeeping/huishoudboekje/data/caddy-root.crt")"
FF_FROM="$(cfg FIREFLY_FROM 2026-10-01)"
FF_TOKEN="$(cfg FIREFLY_TOKEN)"
[[ -n "$FF_TOKEN" ]] || FF_TOKEN="$(cat "$HOME/.marc-os-firefly-token" 2>/dev/null || true)"
STATE="$HOME/.marc-os-firefly-sync"

log() { echo "$(date '+%F %T') firefly: $*"; }
[[ -n "$FF_TOKEN" ]] || { log "overgeslagen: geen FIREFLY_TOKEN in $MAC_ENV"; exit 0; }
[[ -n "$TOKEN" ]] || { log "MISLUKT: geen token voor Marc OS"; exit 1; }

CA=()
[[ -f "$FF_CA" ]] && CA=(--cacert "$FF_CA")
today=$(date +%F)
if [[ "${1:-}" == "--alles" || ! -f "$STATE" ]]; then from="$FF_FROM"; else from=$(date -v-45d +%F 2>/dev/null || date -d '45 days ago' +%F); fi
run="r$(date +%s)"

ff() { curl -fsS "${CA[@]}" --retry 2 -H "Authorization: Bearer $FF_TOKEN" -H "Accept: application/vnd.api+json" "$FF_URL/api/v1/$1"; }
# Eerst controleren: bereikbaar en token goed? Geeft een duidelijke melding in plaats van een kale curl-fout
code=$(curl -sS -o /dev/null -w '%{http_code}' "${CA[@]}" -H "Authorization: Bearer $FF_TOKEN" -H "Accept: application/vnd.api+json" "$FF_URL/api/v1/about/user" 2>/dev/null || true)
case "$code" in
  200) ;;
  401|403) log "MISLUKT: Firefly weigert de token (FIREFLY_TOKEN, ${#FF_TOKEN} tekens). Afgekapt bij plakken of ingetrokken? Maak een nieuwe Personal Access Token."; exit 1 ;;
  000|"") log "MISLUKT: Firefly niet bereikbaar op $FF_URL (draait het Huishoudboekje?)"; exit 1 ;;
  *) log "MISLUKT: Firefly gaf $code op $FF_URL"; exit 1 ;;
esac
post() { curl -fsS --retry 3 --retry-delay 10 -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @- "$URL/api/finance/import?$1"; }

# Kent de server de import al? Een oude versie stuurt door naar /login (307) in plaats van 401 zonder token
case "$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$URL/api/finance/import" 2>/dev/null || true)" in
  401|400|404) ;;
  30*) log "MISLUKT: Marc OS op $URL kent de import nog niet. Draai op de VPS: bash /opt/marc-os/scripts/update.sh"; exit 1 ;;
  *) log "MISLUKT: Marc OS niet bereikbaar op $URL"; exit 1 ;;
esac
pages() { grep -o '"total_pages":[0-9]*' | head -1 | cut -d: -f2; }

accounts=0
for type in asset liabilities; do
  body=$(ff "accounts?type=$type&limit=200&date=$today") || { log "MISLUKT: Firefly niet bereikbaar op $FF_URL"; exit 1; }
  printf '%s' "$body" | post "kind=accounts" >/dev/null || { log "MISLUKT: rekeningen versturen"; exit 1; }
  accounts=$((accounts + $(printf '%s' "$body" | grep -o '"type":"accounts"' | wc -l)))
done

page=1; total=1; tx=0
while (( page <= total )); do
  body=$(ff "transactions?start=$from&end=$today&type=all&limit=200&page=$page") || { log "MISLUKT: transacties pagina $page"; exit 1; }
  total=$(printf '%s' "$body" | pages); total=${total:-1}
  n=$(printf '%s' "$body" | post "kind=transactions&run=$run" | grep -o '"imported":[0-9]*' | cut -d: -f2) || { log "MISLUKT: transacties versturen"; exit 1; }
  tx=$((tx + ${n:-0}))
  page=$((page + 1))
done
printf '' | post "kind=finish&run=$run&from=$from&to=$today&transactions=$tx&accounts=$accounts" >/dev/null || { log "MISLUKT: afronden"; exit 1; }
echo "$today" > "$STATE"
log "$accounts rekeningen en $tx boekingen ($from t/m $today) naar Marc OS"
