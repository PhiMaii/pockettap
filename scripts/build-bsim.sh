#!/usr/bin/env bash
# Firmware (als Simulation) und das simulierte Handy bauen.
set -eu
. "$(dirname "$0")/env.sh"
cd "$WS"
pids=()
west build -b nrf52_bsim -d "$OUT/sim_button" "$ROOT/firmware" >"$WS/logs/sim_button.log" 2>&1 & pids+=($!)
if [ -d "$ROOT/tests/bsim/phone" ]; then
	west build -b nrf52_bsim -d "$OUT/sim_phone" "$ROOT/tests/bsim/phone" >"$WS/logs/sim_phone.log" 2>&1 & pids+=($!)
	west build -b nrf52_bsim -d "$OUT/sim_phone_legacy" "$ROOT/tests/bsim/phone" -- \
		-DCONFIG_BT_TESTING=y -DCONFIG_BT_SMP_SC_PAIR_ONLY=n -DCONFIG_BT_SMP_LEGACY_PAIR_ONLY=y >"$WS/logs/sim_phone_legacy.log" 2>&1 & pids+=($!)
fi
rc=0; for p in "${pids[@]}"; do wait "$p" || rc=1; done
[ $rc = 0 ] || grep -hE 'error:|Error|undefined reference' "$WS"/logs/sim_*.log | cut -c1-220 | head -30
# Zephyr ignoriert Optionen mit fehlender Voraussetzung nur mit einer Warnung
[ $rc != 0 ] || grep -q '^CONFIG_BT_SMP_LEGACY_PAIR_ONLY=y' "$OUT/sim_phone_legacy/zephyr/.config" || rc=1
exit $rc
