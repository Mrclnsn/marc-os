#!/usr/bin/env bash
# import_reason <HTTP-code> <nieuwe logregels>: één korte, leesbare regel voor de app.
# Geen HTML-pagina, geen stacktrace en geen inhoud van importbestanden in de melding.
import_reason() {
  local code=$1 line file
  line=$(grep -m1 -E 'production\.(ERROR|CRITICAL|ALERT|EMERGENCY)' <<<"$2" \
    | sed -E 's/^.*production\.[A-Z]+: //; s/ [{]"exception".*$//' | cut -c1-160 || true)
  if [[ "$line" == *"Permission denied"* ]]; then
    file=$(grep -oE '[A-Za-z0-9._-]+\.json' <<<"$line" | head -n 1 || true)
    echo "importer mag ${file:-een importbestand} niet lezen (bestandsrechten)"
  elif [ -n "$line" ]; then
    echo "importer gaf een fout (HTTP $code): $line"
  else
    echo "importer gaf een fout (HTTP $code), zie het logboek van de importer"
  fi
}
