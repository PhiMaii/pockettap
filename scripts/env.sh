# Gemeinsame Umgebung fuer alle Skripte in WSL. Wird per "source" eingebunden.
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
WS=${POCKETTAP_WS:-$HOME/pockettap-ws}
export ZEPHYR_BASE=$WS/zephyr
export ZEPHYR_SDK_INSTALL_DIR=$WS/zephyr-sdk-1.0.1
export BSIM_OUT_PATH=$WS/tools/bsim
export BSIM_COMPONENTS_PATH=$WS/tools/bsim/components
. "$WS/.venv/bin/activate"
KEY=$ROOT/keys/pockettap_p256.pem
OUT=$WS/build
