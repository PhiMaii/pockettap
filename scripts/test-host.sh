#!/usr/bin/env bash
# Reine C-Logik auf dem PC testen (in WSL ausfuehren).
set -u
root=$(cd "$(dirname "$0")/.." && pwd)
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
flags="-std=c11 -Wall -Wextra -Werror -g -fsanitize=address,undefined -I$root/firmware/src -I$root/tests/host"
rc=0
for t in gesture:gesture battery:battery_level prefs:prefs; do
	test=${t%%:*}; unit=${t##*:}
	gcc $flags "$root/tests/host/test_$test.c" "$root/firmware/src/$unit.c" -o "$out/$test" && "$out/$test" || rc=1
done
[ $rc = 0 ] && echo "PC-Tests: alle bestanden" || echo "PC-Tests: FEHLGESCHLAGEN"
exit $rc
