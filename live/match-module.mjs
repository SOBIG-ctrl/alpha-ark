// The Match class of the server's match hosts (startServer's matchHost.matchModule, set by start.mjs): the game's own, with the
// teammates on the AI seats when the host runs 规程 3.1.2. A host is a process of its own per version, so this runs inside it,
// after the version's data is installed (server/match/host/entry.js). Its console is not shown: what matters goes to teammates.log.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { REPO, ROOT } from './switches.mjs';
import { record } from './recorder.mjs';

const R = (p) => import(pathToFileURL(path.join(REPO, p)).href);
const LOG = process.env.LIVE_LOG || fileURLToPath(new URL('./teammates.log', import.meta.url));
const say = (s) => { try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${s}\n`); } catch { /* the match goes on */ } };
const { getData } = await R('server/data.js');
const { Match: Game } = await R('server/match/Match.js');
const data = getData();
let Out = Game, ours = null;
if (data.config?.version?.id === 'act3autochess@V3_1_2') {
  const { build } = await import('./build.mjs');
  let mates;
  try { mates = await build({ data, log: (s) => say(`problem: ${s}`) }); } catch (e) { say(`the teammates could not be loaded: ${e?.stack || e}`); throw e; }
  say('teammates loaded');
  ours = (m, ps) => mates.plays(ps);
  Out = class extends Game {
    _startRoundAfterOffers(r) {
      const x = super._startRoundAfterOffers(r);
      if (!this.isSolo) say(`[${this.roomCode}] R${r}: ${this.order.map((ps) => `${ps.isBot ? mates.plays(ps) ? 'AI' : 'built-in' : 'player'} ${ps.gd?.band?.(ps.bandId)?.name || ps.bandId} ${ps.lp}`).join(' | ')}`);
      return x;
    }
    reportError(label, e) { say(`[${this.roomCode}] error ${label}: ${e?.stack || e}`); return super.reportError(label, e); }
  };
}
Out = record(Out, { say, ours, repos: { dev: REPO, ark: ROOT } });   // the match log (live/logs/)
/** No time limit on 休整期, as in the player's own installs, also with several people in the room (one person's rooms never had
 * one). LIVE_PREP_TIMED=1 keeps the game's. Only the timer of the prep itself: the battles and the drafts stay as they are. */
export const Match = process.env.LIVE_PREP_TIMED === '1' ? Out : class extends Out {
  constructor(...a) { super(...a); Object.defineProperty(this.gd, 'prepTime', { value: () => null }); }
};
