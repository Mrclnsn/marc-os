#!/usr/bin/env bash
# Nieuwe Enable Banking-applicatie in gebruik nemen voor Geld privé. Draaien op de Mac, in de map marc-os:
#   bash scripts/geld-bank-sleutel.sh ~/Downloads/<app-id>.pem
# Het app-id haalt het script uit de bestandsnaam (zoals Enable Banking hem levert); anders als tweede argument.
# Zet de sleutel op de VPS (/opt/marc-os/geld/secrets/enablebanking.pem, de oude blijft als .oud),
# vult ENABLE_BANKING_APP_ID in .env en herstart de app en de importer. Daarna koppel je de banken
# opnieuw in Marc OS: Geld privé, Bank en import.
set -euo pipefail
VPS="${VPS:-root@179.67.202.123}"
PEM="${1:-}"
fail() { printf "\nFOUT: %s\n" "$*" >&2; exit 1; }
[[ -f "$PEM" ]] || fail "Gebruik: bash scripts/geld-bank-sleutel.sh ~/Downloads/<app-id>.pem [app-id]"
grep -q "PRIVATE KEY" "$PEM" || fail "$PEM is geen privésleutel (verwacht een .pem uit Enable Banking)"
APP_ID="${2:-$(basename "$PEM" .pem)}"
[[ "$APP_ID" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] ||
  fail "Geen app-id gevonden in de bestandsnaam. Geef hem mee: bash scripts/geld-bank-sleutel.sh $PEM <app-id>"

echo "Sleutel en app-id $APP_ID naar de VPS"
scp -q "$PEM" "$VPS:/root/enablebanking.pem.nieuw"
ssh "$VPS" "APP_ID=$APP_ID bash -s" <<'EOF'
set -euo pipefail
cd /opt/marc-os
mkdir -p geld/secrets
[[ -f geld/secrets/enablebanking.pem ]] && cp geld/secrets/enablebanking.pem geld/secrets/enablebanking.pem.oud
mv /root/enablebanking.pem.nieuw geld/secrets/enablebanking.pem
chmod 600 geld/secrets/enablebanking.pem # geld-rechten.sh geeft de app en de importer straks toegang
sed -i '/^ENABLE_BANKING_APP_ID=/d' .env
printf 'ENABLE_BANKING_APP_ID=%s\n' "$APP_ID" >>.env
docker compose up -d app importer >/dev/null
bash scripts/geld-rechten.sh </dev/null
echo "Klaar op de VPS: app en importer herstart met de nieuwe sleutel"
EOF
echo
echo "Koppel nu je banken opnieuw: https://os.marclonsain.nl/geld/prive/bankkoppelingen"
