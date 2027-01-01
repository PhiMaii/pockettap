#!/usr/bin/env bash
# Funktests in der Simulation. Braucht einen fertigen scripts/build.sh-Lauf (Image fuer das Update).
set -eu
. "$(dirname "$0")/env.sh"
"$ROOT/scripts/build-bsim.sh"
mkdir -p "$OUT/sim_runs"
# Dasselbe Programm mit eigener Version: gleiche Pruefsummen in beiden Slots wuerden den Test verfaelschen
python "$WS/bootloader/mcuboot/scripts/imgtool.py" sign --version 99.0.0 --align 4 \
	--header-size 0x200 --slot-size 0x36000 --key "$KEY" \
	"$OUT/button/firmware/zephyr/zephyr.bin" "$OUT/sim_runs/update.signed.bin"
exec python "$ROOT/tests/bsim/run.py" "$@"
