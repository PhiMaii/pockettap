#!/usr/bin/env bash
# Traegt die Version der Webseite in den Footer der angegebenen Seiten ein. Laeuft beim Veroeffentlichen.
# Version = Anzahl der Commits, die web/ geaendert haben. Braucht deshalb die ganze Git-Historie.
set -eu
[ "$(git rev-parse --is-shallow-repository)" = false ] || { echo "Git-Historie ist unvollstaendig"; exit 1; }
number=$(git rev-list --count HEAD -- web)
commit=$(git log -1 --format=%H -- web)
date=$(git log -1 --format=%cs -- web)
link="<a id=\"site\" href=\"https://github.com/PhiMaii/pockettap/commit/$commit\">Webseite Version $number vom $date</a>"
for page in "$@"; do
  sed -i "s|<a id=\"site\".*</a>|$link|" "$page"
  grep -qF "$link" "$page" || { echo "Platzhalter in $page fehlt"; exit 1; }
done
echo "Webseite Version $number vom $date ($commit)"
