#!/usr/bin/env bash
# Geld privé overzetten van de Mac naar de VPS, in één keer: Firefly (database en bijlagen), de sleutels,
# de importinstellingen en de gegevens van het Huishoudboekje. Draaien op de Mac, in de map marc-os:
#   git pull && bash scripts/geld-naar-vps.sh
# Nog een keer, en alles in Geld privé vervangen (ook wat je sindsdien in Marc OS deed):
#   bash scripts/geld-naar-vps.sh --opnieuw
# Het Huishoudboekje op de Mac blijft gewoon draaien. Op de VPS doet scripts/geld-ontvangen.sh de rest.
set -euo pipefail
HB="${HB_DIR:-$HOME/Bookkeeping/huishoudboekje}"
VPS="${VPS:-root@179.67.202.123}"
STAGE=/root/geld-overzetten
AGAIN=""
[[ "${1:-}" == "--opnieuw" ]] && AGAIN="--opnieuw"

say() { printf "\n\033[1m%s\033[0m\n" "$*"; }
fail() { printf "\nFOUT: %s\n" "$*" >&2; exit 1; }

[[ -f "$HB/.env" ]] || fail "Geen .env in $HB. Staat het Huishoudboekje ergens anders? Dan: HB_DIR=/pad/naar/huishoudboekje bash scripts/geld-naar-vps.sh"
cd "$HB"
get() { grep -E "^$1=" .env | head -n 1 | cut -d= -f2- ; }
APP_KEY="$(get APP_KEY)"
FF_TOKEN="$(get FIREFLY_BACKEND_TOKEN)"
IMP_TOKEN="$(get FIREFLY_III_ACCESS_TOKEN)"
[[ -n "$APP_KEY" ]] || fail "APP_KEY ontbreekt in $HB/.env"
[[ -n "$FF_TOKEN" && -n "$IMP_TOKEN" ]] || fail "FIREFLY_BACKEND_TOKEN of FIREFLY_III_ACCESS_TOKEN ontbreekt in $HB/.env"
docker compose ps --status running --services 2>/dev/null | grep -qx db ||
  fail "Het Huishoudboekje draait niet. Start Docker Desktop en daarna: cd $HB && docker compose up -d"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export COPYFILE_DISABLE=1 # geen ._-bestanden van macOS in de tar

say "1/5 Verbinding met de VPS ($VPS)"
ssh -o BatchMode=yes -o ConnectTimeout=10 "$VPS" true || fail "Inloggen op $VPS met ssh lukt niet"
ssh "$VPS" "cd /opt/marc-os && git pull -q --ff-only && test -f scripts/geld-ontvangen.sh" ||
  fail "Code ophalen op de VPS lukt niet (cd /opt/marc-os && git pull)"
ssh "$VPS" "rm -rf $STAGE && mkdir -m 700 -p $STAGE"
echo "  Verbonden, code bijgewerkt"

say "2/5 Sleutels"
{
  echo "FIREFLY_APP_KEY=$APP_KEY"
  echo "FIREFLY_TOKEN=$FF_TOKEN"
  echo "FIREFLY_IMPORTER_TOKEN=$IMP_TOKEN"
  echo "ENABLE_BANKING_APP_ID=$(get ENABLE_BANKING_APP_ID)"
  echo "MONEYBIRD_ADMINISTRATION_ID=$(get MONEYBIRD_ADMINISTRATION_ID)"
  if [[ -s secrets/anthropic.key ]]; then echo "ANTHROPIC_API_KEY=$(tr -d '\r\n' <secrets/anthropic.key)"; fi
  if [[ -s secrets/moneybird.token ]]; then echo "MONEYBIRD_TOKEN=$(tr -d '\r\n' <secrets/moneybird.token)"; fi
} >"$tmp/sleutels.env"
chmod 600 "$tmp/sleutels.env"
files=("$tmp/sleutels.env")
if [[ -s secrets/enablebanking.pem ]]; then files+=(secrets/enablebanking.pem); else echo "  Geen secrets/enablebanking.pem: bankkoppeling later instellen"; fi
echo "  Klaar (Firefly-sleutel, twee tokens, Enable Banking, Moneybird, Claude)"

say "3/5 Firefly: database en bijlagen"
docker compose exec -T db sh -c 'MYSQL_PWD="$MARIADB_PASSWORD" mariadb-dump -u "$MARIADB_USER" --single-transaction --quick --routines --triggers --hex-blob "$MARIADB_DATABASE"' |
  gzip -9 >"$tmp/firefly.sql.gz"
gzip -t "$tmp/firefly.sql.gz"
docker compose exec -T db sh -c 'MYSQL_PWD="$MARIADB_PASSWORD" mariadb -N -u "$MARIADB_USER" "$MARIADB_DATABASE" -e "SELECT COUNT(*) FROM transaction_journals WHERE deleted_at IS NULL"' |
  tr -d '\r' >"$tmp/boekingen-mac.txt" || true
docker compose exec -T app tar -C /var/www/html/storage/upload -cf - . >"$tmp/upload.tar"
files+=("$tmp/firefly.sql.gz" "$tmp/upload.tar" "$tmp/boekingen-mac.txt")
echo "  $(cat "$tmp/boekingen-mac.txt") boekingen, database $(du -h "$tmp/firefly.sql.gz" | cut -f1), bijlagen $(du -h "$tmp/upload.tar" | cut -f1)"

say "4/5 Huishoudboekje: gegevens, documenten en importinstellingen"
docker compose exec -T backend node dist/cli.js snapshot >/dev/null 2>&1 ||
  echo "  Let op: een verse kopie maken lukte niet, de kopie van het laatste uur gaat mee"
[[ -f data/app/snapshot/app.sqlite ]] || fail "data/app/snapshot/app.sqlite ontbreekt"
parts=(snapshot/app.sqlite)
for d in tax reports; do [[ -d "data/app/$d" ]] && parts+=("$d"); done
tar -C data/app -czf "$tmp/app.tar.gz" "${parts[@]}"
shopt -s nullglob
configs=(data/importer/*.json)
if ((${#configs[@]})); then
  tar -C data/importer -czf "$tmp/importer.tar.gz" "${configs[@]##*/}"
  files+=("$tmp/importer.tar.gz")
fi
files+=("$tmp/app.tar.gz")
echo "  Gegevens $(du -h "$tmp/app.tar.gz" | cut -f1), ${#configs[@]} importinstellingen"

say "5/5 Naar de VPS en daar terugzetten (bouwen duurt een paar minuten)"
scp -q "${files[@]}" "$VPS:$STAGE/"
ssh -t "$VPS" "bash /opt/marc-os/scripts/geld-ontvangen.sh $STAGE $AGAIN"
