# 聯合模擬 (終極模擬) on a CPU-only cloud machine: source it from bash (source scripts/cloud_coop_env.sh).
# scripts/coop_env.sh without its WSL / ROCm lines: the same env.sh and the same rule switches, with the repository's own .venv.
# VENV overrides the venv; ECON_SH_ENV overrides the sh_env binary.
cd "$(dirname "${BASH_SOURCE[0]}")/.." || return 1
. "${VENV:-$PWD/.venv}/bin/activate" || return 1
export ECON_MODE=mode_multi_abyss   # exported before env.sh: it picks the co-op boss rules and enemy buffs
source env.sh
export SH_MAP_FEAT=1 ECON_OFFER_FEAT=1 ECON_MERGE_FEAT=1 ECON_OFFER_WAIT=1 SH_ITEM_ROW=1 SH_NO_AUTOSELL=1 SH_OFFER_LOCK=1 ECON_NO_ITEM_SELL=1
export SH_DEV_FIXES=all SH_REAL_FIXES=all,-solomove SH_COCOON_FIX=1 SH_LIVE_LAYERS=all
export ECON_SH_ENV=${ECON_SH_ENV:-$PWD/engine/target/release/sh_env}
