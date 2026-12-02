#!/usr/bin/env bash
# Zet de bestandsrechten van Geld privé. Aangeroepen door update.sh en geld-ontvangen.sh, in de map marc-os.
# Importbestanden (met verwijzingen naar de bankkoppeling): app schrijft, importer (groep 33, www-data) leest,
# anderen niets. De setgid-bit (2750) geeft nieuwe bestanden vanzelf de groep van de importer.
set -euo pipefail

docker compose exec -T -u root app sh -euc '
  data=${GELD_DATA_DIR:-/data/geld}
  chown -R app:app "$data/requests"
  find "$data" -path "$data/importer" -prune -o -exec chmod a+rX {} +
  chown -R app:33 "$data/importer"
  find "$data/importer" -type d -exec chmod 2750 {} +
  find "$data/importer" -type f -exec chmod 0640 {} +
'
