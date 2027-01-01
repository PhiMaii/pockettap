#!/usr/bin/env bash
# Traegt die Version der Webseite in den Footer aller Seiten und in sw.js ein. Laeuft beim Veroeffentlichen.
# Version = Anzahl der Commits, die web/ geaendert haben. Braucht deshalb die ganze Git-Historie.
# Aufruf: bash scripts/stamp-web.sh ORDNER (im Workflow: web)
set -eu
[ "$(git rev-parse --is-shallow-repository)" = false ] || { echo "Git-Historie ist unvollstaendig"; exit 1; }
number=$(git rev-list --count HEAD -- web)
commit=$(git log -1 --format=%H -- web)
date=$(git log -1 --format=%cs -- web)
find "$1" -name index.html | while read -r page; do
  text="Webseite Version $number vom $date"
  if grep -qF '<html lang="en">' "$page"; then text="Website version $number, $date"; fi
  link="<a id=\"site\" href=\"https://github.com/PhiMaii/pockettap/commit/$commit\">$text</a>"
  sed -i "s|<a id=\"site\".*</a>|$link|" "$page"
  grep -qF "$link" "$page" || { echo "Platzhalter in $page fehlt"; exit 1; }
done
sed -i "s|^const VERSION = .*|const VERSION = \"$number-$commit\";|" "$1/sw.js"
grep -qF "$commit" "$1/sw.js" || { echo "Platzhalter in sw.js fehlt"; exit 1; }
echo "Webseite Version $number vom $date ($commit)"
