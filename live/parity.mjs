// The teammates in the remake against the training engine, decision by decision:
//   node live/parity.mjs <sh_env run> [match index=0] [max reports=6]
// The run: sh_env … policy <games> <seed0> <net> 1 on the dev remake (scripts/cloud_remake_env.sh) with SH_TOK=1, SH_PLANS=1,
// ECON_COOP_BANDS and ECON_COOP_NETS naming live/nets. The match here takes the run's seed, seats and order of decisions, and
// every decision with a choice is compared: candidates, tokens, teammates, logits, pick; then LP and the boards' layouts.
process.env.LIVE_OPS = 'trained';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './match.mjs';
import { TM_N, TM_UNITS, TM_UI, TM_F } from './team.mjs';

const [dir, match = '0', reports = '6'] = process.argv.slice(2);
const read = (f, A) => { const b = fs.readFileSync(path.join(dir, f)); return new A(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
const half = (h) => { const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023; return e === 31 ? (f ? NaN : s * Infinity) : e ? s * 2 ** (e - 15) * (1 + f / 1024) : s * 2 ** -14 * (f / 1024); };
const games = JSON.parse(fs.readFileSync(path.join(dir, 'games.json'))).games ?? JSON.parse(fs.readFileSync(path.join(dir, 'games.json')));
const { TI, TF } = JSON.parse(fs.readFileSync(path.join(dir, 'tok.json')));
const D = { a: read('a.i16', Int16Array), kc: read('kc.i32', Int32Array), round: read('round.i16', Int16Array), ct: read('ct.u8', Uint8Array), cA: read('cA.u16', Uint16Array), cB: read('cB.u16', Uint16Array), cI: read('cI.u16', Uint16Array), cY: read('cY.u8', Uint8Array),
  cd: read('cd.f16', Uint16Array), cp: read('cp.i16', Int16Array), lg: read('lg.f32', Float32Array), tn: read('tn.u8', Uint8Array), ti: read('ti.i16', Int16Array), tf: read('tf.f16', Uint16Array), tmu: read('tmu.i16', Int16Array), tmf: read('tmf.f16', Uint16Array) };
const DYN = D.cd.length / D.ct.length;
const seats = games.slice(4 * match, 4 * match + 4);
// each seat's decisions with a choice: [step, first candidate, first token]
const first = games.slice(0, 4 * match).reduce((s, g) => s + g.n, 0);
let k = 0, t = 0; for (let s = 0; s < first; s++) { k += D.kc[s]; t += D.tn[s]; }
let s = first;
const queue = seats.map((g) => { const q = []; for (let i = 0; i < g.n; i++, s++) { if (D.kc[s] > 1) q.push([s, k, t]); k += D.kc[s]; t += D.tn[s]; } return q; });

const diff = { candidates: 0, 'candidate numbers': 0, tokens: 0, 'token numbers': 0, teammates: 0, logits: 0, pick: 0 };
let n = 0, told = 0, worst = 0;
const only = process.env.ONLY;   // report this kind only
const note = (what, e, msg) => { diff[what]++; if ((!only || only === what) && told++ < +reports) console.log(`  ${what}: seat ${e.ps.seat} R${e.m.round} ${e.phase} #${n}: ${msg}`); };
const off = (x, h) => Math.abs(Math.fround(x) - half(h)) > 2e-3 * Math.max(1, Math.abs(x));
const TRACE = process.env.TRACE?.split(':').map(Number);   // from:to, every decision in between
const V = JSON.parse(fs.readFileSync(new URL('../training/econ/versions/v3_1_1/full/vocab.json', import.meta.url)));
const KIND = ['buy', 'sell', 'refresh', 'level', 'end', 'freeze', 'offer', 'card', 'field', 'bench', 'equip', 'link', 'own', 'command'];
function onStep(e) {
  const q = queue[e.ps.seat].shift(); n++;
  if (TRACE && n >= TRACE[0] && n <= TRACE[1]) {
    const nm = (ch, it) => [V.chess[ch - 1], V.items[it - 1]].filter(Boolean).map((x) => e.ps.gd?.chess?.(x)?.name || e.m.gd.chess(x)?.name || e.m.gd.item(x)?.name || x).join(' + ');
    const c = e.cands[e.a], j = q ? q[1] + D.a[q[0]] : 0;
    console.log(`#${n} seat ${e.ps.seat} R${e.m.round} ${e.phase}: funds ${e.ps.funds} | ${q ? (half(D.tf[q[2] * TF + 1]) * 20).toFixed(1) : '?'}; ${c.act.kind} ${nm(c.A || c.B, c.I)} | type ${q ? D.ct[j] : '?'} ${q ? nm(D.cA[j] || D.cB[j], D.cI[j]) : ''}; shop ${e.ps.shop.slots.map((s) => (s && !s.sold ? e.m.gd.chess(s.id)?.name || e.m.gd.item(s.id)?.name : '-')).join(',')}`);
  }
  if (!q) { note('candidates', e, 'the engine has no more decisions'); return; }
  const [s, k, t] = q, { cands, tk, logits, a, others } = e;
  if (D.round[s] !== e.m.round && e.phase !== 'diy') { note('candidates', e, `the engine is in R${D.round[s]}`); return; }
  // the candidates by what they are (type, operators, item, identity, the tokens they point at): the board lists its pieces in
  // another order here than in the engine, which the net does not see
  const here = cands.map((c, j) => `${[c.t, c.A || 0, c.B || 0, c.I || 0, c.Y || 0]} @ ${tk.ptr[j]}`), there = Array.from({ length: D.kc[s] }, (_, j) => `${[D.ct[k + j], D.cA[k + j], D.cB[k + j], D.cI[k + j], D.cY[k + j]]} @ ${[D.cp[2 * (k + j)], D.cp[2 * (k + j) + 1]]}`);
  const at = new Map(); there.forEach((x, j) => { if (!at.has(x)) at.set(x, []); at.get(x).push(j); });
  const to = here.map((x) => at.get(x)?.shift() ?? -1), left = [...at].filter(([, v]) => v.length).map(([x]) => x);
  if (to.includes(-1) || left.length) note('candidates', e, `only here: ${here.filter((_, j) => to[j] < 0).join(' ') || '-'}; only in the engine: ${left.join(' ') || '-'}`);
  else {
    let num = null, gap = 0;
    cands.forEach((c, j) => { for (let i = 0; i < DYN; i++) if (off(c.dyn[i], D.cd[(k + to[j]) * DYN + i])) num ??= `${here[j]} column ${i}: ${c.dyn[i]}, the engine ${half(D.cd[(k + to[j]) * DYN + i])}`; gap = Math.max(gap, Math.abs(logits[j] - D.lg[k + to[j]])); });
    worst = Math.max(worst, gap);
    if (num) note('candidate numbers', e, num);
    if (gap > 0.02) note('logits', e, `apart by ${gap.toFixed(3)}`);
    if (to[a] !== D.a[s] && here[a] !== there[D.a[s]]) note('pick', e, `${here[a]}, the engine ${there[D.a[s]]}`);
  }
  if (tk.ti.length !== D.tn[s] * TI) note('tokens', e, `${tk.ti.length / TI}, the engine ${D.tn[s]}`);
  else {
    const i = tk.ti.findIndex((x, i) => x !== D.ti[t * TI + i]); if (i >= 0) note('tokens', e, `${Math.floor(i / TI)} (type ${tk.ti[i - i % TI]}) column ${i % TI}: ${tk.ti[i]}, the engine ${D.ti[t * TI + i]}`);
    const f = tk.tf.findIndex((x, i) => off(x, D.tf[t * TF + i])); if (f >= 0) note('token numbers', e, `${Math.floor(f / TF)} (type ${tk.ti[Math.floor(f / TF) * TI]}) column ${f % TF}: ${tk.tf[f]}, the engine ${half(D.tf[t * TF + f])}`);
  }
  for (let j = 0; j < TM_N; j++) {
    const u = D.tmu.subarray((s * TM_N + j) * TM_UNITS * TM_UI, (s * TM_N + j + 1) * TM_UNITS * TM_UI), w = new Int16Array(u.length); (others[j]?.u || []).forEach((r, i) => w.set(r, i * TM_UI));
    const i = w.findIndex((x, i) => x !== u[i]), f = [...others[j].f].findIndex((x, i) => off(x, D.tmf[(s * TM_N + j) * TM_F + i]));
    if (i >= 0 || f >= 0) { note('teammates', e, i >= 0 ? `${j}: unit ${Math.floor(i / TM_UI)}` : `${j}: number ${f}: ${others[j].f[f]}, the engine ${half(D.tmf[(s * TM_N + j) * TM_F + f])}`); break; }
  }
}
const { play, mates, rng } = await setup({ onStep });
const { m, end, errors } = await play(seats[0].seed, (m) => {
  for (const ps of m.order) ps._wantBand = seats[ps.seat].band;
  // the engine's order of decisions (coop.rs interleave_prep): one each in cycles, shuffled; then every seat's layout
  let waiting = [];
  m.scheduleBotPrep = function (ps) {
    waiting.push(ps); if (waiting.length < this.alivePlayers().length) return;
    const all = waiting; waiting = [];
    this.later(1, () => {
      const r = rng.createRng(rng.deriveSeed(this.seed, `prep-order:${this.round}`)), strat = all.map((ps) => this.botFor(ps)), gens = all.map((ps, i) => strat[i].prepBegin(this, ps, {}));
      let live = all.map((_, i) => i);
      while (live.length) { const order = live.slice(); r.shuffle(order); for (const i of order) if (gens[i].next().done) live = live.filter((x) => x !== i); }
      all.forEach((ps, i) => { for (const _ of strat[i].prepEnd(this, ps, null)); if (!ps.ready) { ps.autoPickCommands(); ps.resolveTemp(); ps.setReady(true); } });
    });
  };
});
console.log(`seed ${seats[0].seed}: ${n} decisions compared; logits at most ${worst.toFixed(4)} apart; different: ${Object.entries(diff).filter(([, v]) => v).map(([w, v]) => `${w} ${v}`).join(', ') || 'none'}; ${queue.reduce((a, q) => a + q.length, 0)} engine decisions not reached; ${errors.length} errors`);
for (const ps of m.order) console.log(`  seat ${ps.seat} ${ps.bandId} LP here ${mates.stateOf(ps).rounds.map((x) => x.lp)}; engine ${seats[ps.seat].real.lp.map((x) => x[1])}`);
// the layouts asked of the placement generator: the pieces' tiles, by round, until the seat's decisions part
const tiles = (plan) => plan.map(([, k, d]) => `${k}${d[0]}`).sort().join(' ');
for (const ps of m.order) {
  const mine = mates.stateOf(ps).rounds, theirs = seats[ps.seat].real.picks || [], same = theirs.map((p) => { const x = mine.find((y) => y.r === p[0]); return Array.isArray(p[7]) && x?.layout && tiles(x.layout.plan) === tiles(p[7]) ? p[0] : `(${p[0]})`; });
  console.log(`  seat ${ps.seat} same layout in R${same.join(' ')}`);
  if (process.env.SHOW) { const r = +process.env.SHOW, a = mine.find((y) => y.r === r), b = theirs.find((p) => p[0] === r); console.log('   here  ', JSON.stringify(a.layout), JSON.stringify(a.board)); console.log('   engine', JSON.stringify(b)); }
}
console.log(`  here ${end?.victory ? 'won' : 'lost'}, hidden core ${!!end?.hiddenCleared}; engine ${seats[0].real.win ? 'won' : 'lost'}, ${seats[0].real.hcl}`);
process.exit(Object.values(diff).some(Boolean) || errors.length ? 1 : 0);
