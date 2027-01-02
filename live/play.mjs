// Whole matches of the unmodified dev remake with the nets on all four seats (virtual time):
//   node live/play.mjs [games=1] [seed0=12000000]
// env: LIVE_OPS=trained: the 潜能 / 练度 of the training (default: the game's own for AI seats)
import { setup } from './match.mjs';

const [games = 1, seed0 = 12000000] = process.argv.slice(2).map(Number);
const { play, mates } = await setup();
let bad = 0;
for (let seed = seed0; seed < seed0 + games; seed++) {
  const t0 = Date.now(), { m, end, done, errors } = await play(seed);
  console.log(`${seed}: R${m.round} ${end?.victory ? 'won' : 'lost'}${end?.hiddenCleared ? ' + hidden core' : ''}, ${((Date.now() - t0) / 1000).toFixed(0)} s, ${errors.length} errors`);
  for (const ps of m.order) {
    const S = mates.stateOf(ps), P = S.rounds, sum = (k) => P.reduce((a, x) => a + x[k], 0), max = (k) => Math.round(Math.max(0, ...P.map((x) => x[k] || 0)));
    const refused = P.filter((x) => x.layout && !x.layout.ok).map((x) => `R${x.r} ${x.layout.why}`);
    console.log(`  ${ps.bandId.padEnd(14)} LP ${P.map((x) => x.lp).join(' ')} → ${ps.lp}; ${sum('acts')} actions, ${sum('fails')} refused; slowest step ${max('ms')} ms, layout ${max('layoutMs')} ms; ${refused.length ? `layouts refused: ${refused.join(' | ')}` : 'every layout applied'}`);
    bad += S.errs.length + refused.length;
  }
  for (const e of new Set(errors)) console.log('  ERROR', e);
  bad += errors.length + (done ? 0 : 1);
  m.dispose?.();
}
process.exit(bad ? 1 : 0);
