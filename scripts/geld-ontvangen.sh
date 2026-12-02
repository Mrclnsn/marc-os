#!/usr/bin/env bash
# Geld privé overzetten, het deel op de VPS. Wordt gestart door scripts/geld-naar-vps.sh op de Mac,
# die de bestanden eerst in <map> zet:
#   bash /opt/marc-os/scripts/geld-ontvangen.sh /root/geld-overzetten [--opnieuw]
# Vult de sleutels aan in .env, zet het profiel geld aan, werkt Marc OS bij (update.sh), zet Firefly
# terug (database en bijlagen), neemt de gegevens van het Huishoudboekje over en ruimt daarna op.
set -euo pipefail
DIR=/opt/marc-os
STAGE="${1:?Gebruik: geld-ontvangen.sh <map> [--opnieuw]}"
AGAIN="${2:-}"
ENVF="$DIR/.env"
cd "$DIR"

say() { printf "\n\033[1m%s\033[0m\n" "$*"; }
fail() { printf "\nFOUT: %s\n" "$*" >&2; exit 1; }
val() { grep -E "^$1=" "$ENVF" | head -n 1 | cut -d= -f2- || true; }
setenv() {
  local k="$1" v="$2" cur
  [[ -n "$v" ]] || return 0
  cur="$(val "$k")"
  if [[ -n "$cur" ]]; then
    [[ "$cur" == "$v" ]] || echo "  $k stond al ingevuld, niet gewijzigd"
    return 0
  fi
  sed -i "/^$k=/d" "$ENVF"
  printf '%s=%s\n' "$k" "$v" >>"$ENVF"
  echo "  $k ingevuld"
}
[[ -f "$STAGE/sleutels.env" && -f "$STAGE/firefly.sql.gz" && -f "$STAGE/app.tar.gz" ]] || fail "Bestanden van de Mac ontbreken in $STAGE"

# Niet per ongeluk overschrijven wat er na een eerdere overstap in Marc OS is gedaan
if [[ "$AGAIN" != "--opnieuw" ]] && docker compose ps --status running --services | grep -qx db; then
  q() { docker compose exec -T db psql -U marcos -d marcos -tAc "$1" 2>/dev/null || true; }
  if [[ "$(q "SELECT to_regclass('hb.migration_run') IS NOT NULL")" == "t" && "$(q "SELECT count(*) FROM hb.migration_run")" != "0" ]]; then
    fail "Geld privé is al eerder overgezet. Alles opnieuw (en wat je sindsdien deed kwijt)? Draai op de Mac: bash scripts/geld-naar-vps.sh --opnieuw"
  fi
fi

say "Sleutels in .env"
cur_key="$(val FIREFLY_APP_KEY)"
new_key="$(grep -E '^FIREFLY_APP_KEY=' "$STAGE/sleutels.env" | cut -d= -f2-)"
[[ -z "$cur_key" || "$cur_key" == "$new_key" ]] || fail "FIREFLY_APP_KEY in .env verschilt van die op de Mac. Haal hem weg uit .env als de Mac de juiste heeft."
while IFS= read -r line; do
  [[ "$line" == *=* ]] && setenv "${line%%=*}" "${line#*=}"
done <"$STAGE/sleutels.env"
profiles="$(val COMPOSE_PROFILES)"
if [[ ",$profiles," != *",geld,"* ]]; then
  sed -i '/^COMPOSE_PROFILES=/d' "$ENVF"
  printf 'COMPOSE_PROFILES=%s\n' "${profiles:+$profiles,}geld" >>"$ENVF"
  echo "  Profiel geld aangezet (COMPOSE_PROFILES=${profiles:+$profiles,}geld)"
fi
chmod 600 "$ENVF"

mkdir -p geld/importer geld/secrets geld/ops geld/requests
if [[ -f "$STAGE/enablebanking.pem" && ! -s geld/secrets/enablebanking.pem ]]; then
  cp "$STAGE/enablebanking.pem" geld/secrets/enablebanking.pem
  echo "  Sleutel van Enable Banking geplaatst"
fi
if [[ -f "$STAGE/importer.tar.gz" ]]; then
  tar -xzf "$STAGE/importer.tar.gz" -C geld/importer
  echo "  Importinstellingen geplaatst"
fi

say "Marc OS bijwerken en Firefly starten"
bash scripts/update.sh

say "Firefly terugzetten"
docker compose stop firefly importer geld-ops >/dev/null
docker compose exec -T firefly-db sh -c 'mariadb -u root -p"$MARIADB_ROOT_PASSWORD" -e "DROP DATABASE IF EXISTS firefly; CREATE DATABASE firefly CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; GRANT ALL ON firefly.* TO '"'"'firefly'"'"'@'"'"'%'"'"'; FLUSH PRIVILEGES;"'
gunzip -c "$STAGE/firefly.sql.gz" | docker compose exec -T firefly-db sh -c 'mariadb -u root -p"$MARIADB_ROOT_PASSWORD" firefly'
echo "  Database teruggezet"
vps_count=$(docker compose exec -T firefly-db sh -c 'mariadb -N -u root -p"$MARIADB_ROOT_PASSWORD" firefly -e "SELECT COUNT(*) FROM transaction_journals WHERE deleted_at IS NULL"' | tr -d '\r')
mac_count=$(cat "$STAGE/boekingen-mac.txt" 2>/dev/null || true)
echo "  Boekingen: Mac ${mac_count:-?}, VPS $vps_count"
[[ -z "$mac_count" || "$mac_count" == "$vps_count" ]] || fail "Het aantal boekingen klopt niet (Mac $mac_count, VPS $vps_count)"
if [[ -f "$STAGE/upload.tar" ]]; then
  docker cp - "$(docker compose ps -aq firefly)":/var/www/html/storage/upload <"$STAGE/upload.tar"
  echo "  Bijlagen teruggezet"
fi
# De planner mag meteen opnieuw importeren (niet pas een uur na een mislukte poging)
rm -f geld/ops/import.try geld/ops/import.err geld/ops/firefly-cron.try geld/ops/firefly-cron.err
# Nieuwe container: Firefly haalt zijn sleutels dan uit de teruggezette database, zodat de tokens van de Mac werken
docker compose up -d --force-recreate firefly importer geld-ops >/dev/null
docker compose exec -T -u root firefly chown -R www-data:www-data /var/www/html/storage/upload
printf "  Wachten op Firefly"
ok=""
for _ in $(seq 1 60); do
  if docker compose exec -T app sh -c 'wget -qO- --header "Authorization: Bearer $FIREFLY_TOKEN" --header "Accept: application/vnd.api+json" http://firefly:8080/api/v1/about' 2>/dev/null | grep -q '"version"'; then
    ok=1
    break
  fi
  printf "."
  sleep 5
done
echo
[[ -n "$ok" ]] || fail "Firefly antwoordt niet met FIREFLY_TOKEN. Kijk met: docker compose logs --tail 50 firefly"
echo "  Firefly draait en Marc OS kan erbij"

say "Gegevens van het Huishoudboekje overnemen"
rm -rf geld/overzetten
mkdir -p geld/overzetten
tar -xzf "$STAGE/app.tar.gz" -C geld/overzetten
docker compose run --rm migrate npx tsx scripts/hb-migrate.ts /data/geld/overzetten --opnieuw

say "Afronden"
docker compose exec -T -u root app sh -c 'chown -R app:app /data/geld/importer /data/geld/requests && chmod -R a+rX /data/geld' || true
# Herstart: Marc OS meldt zich opnieuw aan bij Firefly (webhook) met de teruggezette gegevens
docker compose restart app >/dev/null
rm -rf geld/overzetten "$STAGE"
for _ in $(seq 1 40); do
  docker compose exec -T app wget -qO- http://127.0.0.1:3000/api/health 2>/dev/null | grep -q '"ok":true' && break
  sleep 3
done
echo "  Tijdelijke bestanden opgeruimd"
echo "  De bankimport draait nu op de achtergrond; nieuwe boekingen verschijnen binnen een paar minuten"
say "Klaar. Open Geld privé, Overstap op https://$(val DOMAIN)/geld/prive/overstap"
