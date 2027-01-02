// The input / candidate switches the role nets were trained with (scripts/coop_roles.sh on the dev remake). The author's JS
// modules (training/econ/…) read them from the environment when they are imported: import this file first.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../', import.meta.url));
/** the Stronghold-Protocol checkout the match runs in */
export const REPO = path.resolve(process.env.SP_REPO || path.join(ROOT, 'third_party', 'Stronghold-Protocol-r130'));
const TRAINED = {
  ECON_VERSION: 'act3autochess@V3_1_1',   // the nets' vocabulary and tables (the game itself is on V3_1_2)
  ECON_MORPHFEAT: '1', ECON_MERGE_FEAT: '1', ECON_OFFER_FEAT: '1', ECON_OFFER_WAIT: '1', SH_MAP_FEAT: '1', SH_ITEM_ROW: '1',
  ECON_DIY_TIERS: '5', ECON_DIY_POOL: path.join(ROOT, 'data', 'pool', 'diy_pool.json'),
};
for (const k of Object.keys(process.env)) if (/^(ECON_|SH_)/.test(k)) delete process.env[k];   // nothing else may change what the nets see
Object.assign(process.env, TRAINED, { SP_REPO: REPO });
