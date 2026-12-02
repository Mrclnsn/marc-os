#!/usr/bin/env bash
# Controles op back-upbestanden; wordt ingelezen door scripts/cron.sh.

# gzip_dump_ok <bestand.gz> <kenmerk>: is het hele bestand uit te pakken en staat het kenmerk in het begin?
# Geen pipefail bij het lezen van het begin: head stopt eerder dan gunzip, en die krijgt dan SIGPIPE
# (exit 141), waardoor een goede dump groter dan ongeveer 64 KB als mislukt zou tellen.
gzip_dump_ok() {
  local header
  gunzip -t "$1" 2>/dev/null || return 1
  header=$(set +o pipefail; gunzip -c "$1" 2>/dev/null | head -c 2000)
  grep -q "$2" <<<"$header"
}
