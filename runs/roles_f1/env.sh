# the guard run: 複奏 is the player's seat and stays fixed; Touch starts from the third run's 阿米婭
export REMAKE_SH_ENV=$PWD/engine/target/release/sh_env.r130 WARD=band_bonus
export ROLES=band_amedic=guard,band_amiya=guard,band_weakness=guard FIXED_NETS=band_bonus=runs/roles_b3/band_bonus_cur
export INIT=band_amedic=runs/roles_b3/band_amiya/state.pt,band_amiya=runs/roles_b3/band_amiya/state.pt,band_weakness=runs/roles_c1/band_weakness/state.pt
export FROM=band_amedic=runs/guard_src,band_amiya=runs/roles_b3,band_weakness=runs/roles_c1
export ECON_MB=512 ECON_UPD_FRAC=0.3 ECON_LR=5e-5 ECON_EVAL_GAMES=0
