// A four-AI match of the dev remake in virtual time, for play.mjs and parity.mjs.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO, ROOT } from './switches.mjs';
import { build } from './build.mjs';
import { record } from './recorder.mjs';

const R = (p) => import(pathToFileURL(path.join(REPO, p)).href);
export const VERSION = 'act3autochess@V3_1_2', MODE = 'mode_multi_abyss';
const quiet = { info() {}, debug() {}, warn() {}, error() {} };

/** log: options of the match log (recorder.mjs; off unless { always: true } or LIVE_LOG_AI=1) */
export async function setup({ onStep, log = {} } = {}) {
  process.argv.push('--version', VERSION);
  await R('tools/versions/runtime.mjs');
  const { Match: Game } = await R('server/match/Match.js'), { VirtualScheduler } = await R('server/match/scheduler.js');
  const { runMatch } = await R('tools/ai/run-match.mjs'), { getData } = await R('server/data.js');
  const rng = await R('server/sim/rng.js');
  const data = getData({ log: quiet });
  const mates = await build({ data, onStep, log: (s) => console.log('  !', s) });
  const Match = record(Game, { ours: (m, ps) => mates.plays(ps), say: (s) => console.log('  !', s), repos: { dev: REPO, ark: ROOT }, ...log });
  /** plays one match → { m, end, done, errors }; `before(m)` may change the match first; `people`: that many of the
   * seats are persons (whoever calls plays them, through m.handle), with these own operators; opts: Match options */
  async function play(seed, before = null, { people = 0, diy, opts = {} } = {}) {
    const errors = []; let end = null;
    const m = new Match({ roomCode: 'LIVE', mode: 'coop', difficulty: data.config.modes[MODE].difficulty, modeId: MODE, seed, data,
      seats: [0, 1, 2, 3].map((seat) => ({ seat, playerId: `ai_${seat}`, name: `AI${seat}`, isBot: seat >= people, connected: true, ...(seat < people ? { diy } : {}) })),
      scheduler: new VirtualScheduler(), log: { ...quiet, error: (...a) => errors.push(a.map(String).join(' ').slice(0, 300)) }, send: () => true, broadcast: () => {}, ...opts, onEnd: (s) => { end = s; } });
    before?.(m);
    m.start();
    const done = await runMatch(m, () => end != null, { maxSteps: 5e6 });
    return { m, end, done, errors: [...(m.errors || []).map((e) => `${e.label}: ${e.message}`), ...errors] };
  }
  return { play, mates, rng, Match, data };
}
