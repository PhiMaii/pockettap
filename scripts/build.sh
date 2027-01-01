#!/usr/bin/env bash
# Firmware und MCUboot fuer den echten Knopf bauen. Aufruf in WSL: scripts/build.sh [-p]
set -eu
. "$(dirname "$0")/env.sh"
[ -f "$KEY" ] || { echo "Kein Schluessel, zuerst scripts/keygen.sh"; exit 1; }
pristine=auto; [ "${1:-}" = "-p" ] && pristine=always
cd "$WS"
west build -p $pristine --sysbuild -b holyiot_21011 -d "$OUT/button" "$ROOT/firmware" -- \
	-DBOARD_ROOT="$ROOT/firmware" \
	-DSB_CONFIG_BOOT_SIGNATURE_KEY_FILE="\"$KEY\""
