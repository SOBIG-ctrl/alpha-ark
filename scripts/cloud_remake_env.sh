# scripts/cloud_coop_env.sh with the battles, the card pool and the enemy table of the web remake's latest dev branch (規程 3.1.2,
# scripts/fetch_dev_remake.sh): the engine plays the preps, the remake's own code the battles (engine/src/remake.rs). Source it from bash.
source "$(dirname "${BASH_SOURCE[0]}")/cloud_coop_env.sh" || return 1
export SH_REMAKE_BATTLES=$PWD/third_party/Stronghold-Protocol-r130 SH_REMAKE_VERSION=act3autochess@V3_1_2
export SH_DATA_DIR=$SH_REMAKE_BATTLES/data/versions/act3autochess-v3_1_2 SH_ENEMY_BUFFS=
export SH_BOSSRULES=$PWD/data/bossrules_mode_multi_abyss_v3_1_2.json
export SH_DIY=$PWD/engine/diy_v3_1_2.json
export ECON_SH_ENV=${REMAKE_SH_ENV:-$ECON_SH_ENV}
[ -d "$SH_DATA_DIR" ] || { echo "run scripts/fetch_dev_remake.sh first"; return 1; }
