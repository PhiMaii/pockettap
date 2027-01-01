#!/usr/bin/env bash
# Vor jedem Flashen: sperrt das Programm den Chip nicht, liegt es im richtigen Bereich, stimmt die
# Signatur? Liest nur. Aufruf: check-image.sh [Build-Ordner]
set -eu
. "$(dirname "$0")/env.sh"
python - "${1:-$OUT/button}" "$KEY" "$WS" <<'P'
import re, subprocess, sys
from pathlib import Path
from intelhex import IntelHex
build, key, ws = Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3])
objdump = next(ws.glob("zephyr-sdk-1.0.1/**/arm-zephyr-eabi-objdump"))
bad = 0
def check(ok, text):
    global bad
    bad += not ok
    print("ok  " if ok else "FAIL", text)
for name, hexfile, lo, hi in (("mcuboot", "zephyr.hex", 0, 0xC000),
                              ("firmware", "zephyr.signed.hex", 0xC000, 0x42000)):
    z = build / name / "zephyr"
    config = (z / ".config").read_text()
    check("CONFIG_NRF_APPROTECT_USE_UICR=y" in config and "CONFIG_NRF_APPROTECT_LOCK=y" not in config,
          f"{name}: APPROTECT wird nicht aktiviert (Konfiguration)")
    dts = (z / "zephyr.dts").read_text()
    check(not re.search(r"gpio-as-nreset|nfct-pins-as-gpios", dts),
          f"{name}: kein Umbau von Reset-/NFC-Pins (wuerde UICR beschreiben)")
    dis = subprocess.run([objdump, "-d", z / "zephyr.elf"], capture_output=True, text=True,
                         check=True).stdout
    uses = []
    for func in re.split(r"\n\n", dis):
        lines = func.strip().splitlines()
        for i, l in enumerate(lines):
            if re.search(r"0x10001[0-9a-f]{3}\b|\.word\s+0x10001[0-9a-f]{3}", l):
                uses.append((lines[0], " ".join(lines[i + 1].split()[3:]) if i + 1 < len(lines) else ""))
    only_read = all("<SystemInit>" in f and nxt.startswith("ldr") for f, nxt in uses)
    check(only_read, f"{name}: UICR wird hoechstens in SystemInit gelesen ({len(uses)} Stelle)")
    seg = IntelHex(str(z / hexfile)).segments()
    check(seg[0][0] >= lo and seg[-1][1] <= hi,
          f"{name}: liegt in {seg[0][0]:#x}-{seg[-1][1]:#x}, erlaubt {lo:#x}-{hi:#x}")
r = subprocess.run([sys.executable, ws / "bootloader/mcuboot/scripts/imgtool.py", "verify", "-k", key,
                    build / "firmware/zephyr/zephyr.signed.bin"], capture_output=True, text=True)
check(r.returncode == 0, "Signatur: " + " / ".join(r.stdout.split("\n")[:2]))
sys.exit(1 if bad else 0)
P
