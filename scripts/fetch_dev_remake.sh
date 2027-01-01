#!/bin/bash
# The web remake's dev branch the role training plays its battles on (engine/src/remake.rs): commit REMAKE_COMMIT (r130,
# 2026-12-26), unmodified, in third_party/Stronghold-Protocol-r130. Needs scripts/fetch_upstream.sh's checkout (its objects).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); source "$ROOT/data/upstream.env"
REMAKE_COMMIT=${REMAKE_COMMIT:-9a1ffcc4}; D=$ROOT/third_party/Stronghold-Protocol-r130
[ -d "$D/.git" ] || git clone -q --no-checkout --reference-if-able "$ROOT/third_party/Stronghold-Protocol" --dissociate "$SP_URL" "$D"
git -C "$D" cat-file -e "$REMAKE_COMMIT^{commit}" 2>/dev/null || git -C "$D" fetch -q origin dev
git -C "$D" -c advice.detachedHead=false checkout -q -f --detach "$REMAKE_COMMIT"
echo "$D: $(git -C "$D" log -1 --format='%h %cd' --date=short)"
