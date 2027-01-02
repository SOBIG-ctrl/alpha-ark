// The teammates with this folder's nets and the placement generator, installed on Match.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ROOT, REPO } from './switches.mjs';
import { loadGen } from './gen.mjs';
import { makeTeammates } from './teammates.mjs';
import { install } from './install.mjs';

/** the strategies in the order the AI seats take them: Touch always plays; 复奏 only when one of the three is taken */
export const MATES = ['band_amedic', 'band_amiya', 'band_weakness', 'band_bonus'];

export async function build({ data, log, onStep }) {
  const nets = MATES.map((b) => [b, fileURLToPath(new URL(`./nets/${b}`, import.meta.url))]);
  const gen = loadGen(process.env.LIVE_PLACEMENT || path.join(ROOT, 'models', 'placement-v0.2.0.genrs'));
  // 潜能 1, 6★ at 练度 3 and the others at 0, as trained; unset: the game's own for AI seats (潜能 6, 练度 3)
  const ops = process.env.LIVE_OPS === 'trained' ? (_, rarity) => ({ potential: 1, cultivate: rarity === 6 ? 3 : 0 }) : null;
  const mates = await makeTeammates({ data, gen, nets, ops, log, onStep });
  const { Match } = await import(pathToFileURL(path.join(REPO, 'server', 'match', 'Match.js')).href);
  install(Match, mates, data);
  return mates;
}
