#!/usr/bin/env bash
# Privaten Signaturschluessel einmalig erzeugen. Ueberschreibt nie einen vorhandenen.
set -eu
. "$(dirname "$0")/env.sh"
[ -e "$KEY" ] && { echo "Schluessel existiert schon: $KEY"; exit 1; }
mkdir -p "$(dirname "$KEY")"
python "$WS/bootloader/mcuboot/scripts/imgtool.py" keygen -t ecdsa-p256 -k "$KEY"
echo "Erzeugt: $KEY  -> jetzt an einem zweiten Ort sichern!"
