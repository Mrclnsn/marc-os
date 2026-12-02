#!/usr/bin/env bash
# Zet de bestandsrechten van Geld privé. Aangeroepen door update.sh, geld-ontvangen.sh en geld-bank-sleutel.sh.
# Importbestanden en sleutels (Enable Banking): app is eigenaar, importer (groep 33, www-data) leest,
# anderen niets. De setgid-bit (2750) geeft nieuwe bestanden vanzelf de groep van de importer.
set -euo pipefail

docker compose exec -T -u root app sh -euc '
  data=${GELD_DATA_DIR:-/data/geld}
  chown -R app:app "$data/requests"
  find "$data" \( -path "$data/importer" -o -path "$data/secrets" \) -prune -o -exec chmod a+rX {} +
  for dir in "$data/importer" "$data/secrets"; do
    chown -R app:33 "$dir"
    find "$dir" -type d -exec chmod 2750 {} +
    find "$dir" -type f -exec chmod 0640 {} +
  done
'
