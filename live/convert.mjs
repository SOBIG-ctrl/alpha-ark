// The match logs as training data:  node live/convert.mjs <out folder> [--seats human|teammate|all] [--unfinished] [log or folder …]
// (default: the person's seats of every finished match in live/logs/). Writes into the folder
//   econ.npz         the decisions, as training/econ/full/attn/train.py reads them (extract.py's arrays; also tmu / tmf, the
//                    teammate input). The label is what was chosen: its logit is 0 and every other candidate's −30, so train.py's
//                    softmax target is the choice itself. There is no critic's value (0)
//   placement.jsonl  the layouts the battles began with, as training/train/gen/build_data.py reads them: the state, and the
//                    person's layout as start and best, with how the round went. Steps on the way there are not in it
//   report.json      what was not used and why, with examples; also printed
// Actions are matched to the candidates of training/econ/full/cands.mjs in the state before them, as the teammates list them
// (teammates.mjs econCands); what only the full list has is used with the full list, and counted ("outside our nets' choices").
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openLog, loadGame, readLog } from './logs.mjs';
import { genState, summonInfo } from './placement.mjs';
import { makeTeammates } from './teammates.mjs';
import { TM_N, TM_UNITS, TM_UI, TM_F } from './team.mjs';

export const VERSION = 'act3autochess@V3_1_2';
const OTHER = -30;
/** the actions after which the teammates score their lineup again (teammates.mjs prepBegin) */
const RESCORE = new Set(['field', 'bench', 'sell', 'equip', 'buy', 'offer']);

let tools = null;
export async function loadTools() {
  if (!tools) { const { data } = await loadGame(VERSION); tools = { ...(await makeTeammates({ data, gen: null, nets: [] })).tools, data }; }
  return tools;
}

// ---- what an action was
/** → { use: [candidate acts] } (a swap is two), or { skip } (nothing for the economy net), or { miss } (no candidate for it) */
function meaning(m, ps, { msg }) {
  const at = (uid) => ps.find(uid), item = (uid) => at(uid)?.piece.kind === 'item';
  switch (msg.t) {
    case 'g.buy': return { use: [{ kind: 'buy', idx: msg.slot }] };
    case 'g.refresh': return { use: [{ kind: 'refresh' }] };
    case 'g.levelUp': return { use: [{ kind: 'level' }] };
    case 'g.freeze': return ps.shop.frozen ? { thaw: true } : { use: [{ kind: 'freeze' }] };
    case 'g.sell': return { use: [{ kind: 'sell', uid: msg.uid }] };
    case 'g.equip': return msg.replaceUid != null && at(msg.replaceUid)?.piece.uid === msg.replaceUid && at(msg.targetUid)?.piece.items?.some((x) => x.uid === msg.replaceUid)
      ? { miss: 'equipping in place of another item' } : { use: [{ kind: 'equip', item: msg.itemUid, target: msg.targetUid }] };
    case 'g.reward': return { use: [{ kind: 'offer', idx: msg.idx }] };
    case 'g.ready': return msg.ready ? { use: [{ kind: 'end' }] } : { unready: true };
    case 'g.choice': return msg.choiceId === undefined ? { use: [{ kind: 'card', idx: msg.idx }] } : { miss: 'a choice of one\'s own during the prep' };
    case 'g.diyBring': return { diy: msg.slots };
    case 'g.move': {
      const x = at(msg.uid), to = msg.to || {}; if (!x) return { skip: 'layout' };
      if (x.piece.kind !== 'chess') return { skip: 'layout' };
      if (x.area === 'board') {
        if (to.area === 'board') return { skip: 'layout' };
        const other = ps.hand[to.idx];
        return { use: [{ kind: 'bench', uid: x.piece.uid }, ...(other?.kind === 'chess' ? [{ kind: 'field', uid: other.uid }] : [])] };
      }
      if (to.area !== 'board') return { skip: 'layout' };
      const on = ps.board.get(`${to.row},${to.col}`), field = { kind: 'field', uid: x.piece.uid };
      if (x.area !== 'hand') return { miss: 'fielding straight from the overflow' };
      return { use: [...(on?.kind === 'chess' ? [{ kind: 'bench', uid: on.uid }] : []), field] };
    }
    case 'g.art': return { miss: 'using an art' };
    case 'g.command': case 'g.commandChoice': return { miss: 'a strategy\'s command' };
    case 'g.destroy': return { miss: item(msg.uid) ? 'destroying an item' : 'destroying' };
    case 'g.unequip': return { miss: 'taking an item off' };
    case 'g.band': case 'g.bandSkip': case 'g.infoReady': case 'g.bondGroup': case 'g.rerollVote': case 'room.loadout': return { skip: 'before round 1' };
    case 'g.autoplay': case 'g.pause': case 'g.leave': return { skip: 'not play' };
    default: return { miss: msg.t };
  }
}
const same = (a, b) => a.kind === b.kind && ['idx', 'uid', 'item', 'target'].every((k) => a[k] === b[k]);

/**
 * The plan of a log: line → what to take from it. Within one prep, putting a piece on and taking it off again cancel (only the
 * last counts when something remains), as do locking and unlocking the shop, and being ready and taking that back.
 */
function plan(log, seats, count) {
  const todo = new Map(), prep = new Map();
  const drop = (e, why) => { e.off.add(why.act); count.skip(why.as); };
  const close = (seat) => {
    const p = prep.get(seat); if (!p) return; prep.delete(seat);
    for (const list of p.pieces.values()) { const keep = list.length % 2 ? list.at(-1) : null; for (const x of list) if (x !== keep) drop(x.e, { act: x.act, as: 'taken back' }); }
    const locks = p.locks; if (locks.length > 1 || locks[0]?.thaw) { const keep = locks.length % 2 ? locks.at(-1) : null; for (const x of locks) if (x !== keep || x.thaw) { if (x.thaw) { if (x === keep) count.miss('unlocking the shop', log, x.line, x.seat); else count.skip('taken back'); } else drop(x.e, { act: x.act, as: 'taken back' }); } }
    p.ends.forEach((x, i) => { if (i < p.ends.length - 1 || p.open) drop(x.e, { act: x.act, as: 'taken back' }); });
  };
  log.walk((line) => {
    if (line.k === 'round' || line.k === 'fight' || line.k === 'end') for (const s of [...prep.keys()]) close(s);
    if (line.k !== 'step' || !seats(line)) return;
    const { seat } = line, ps = log.seat(seat);
    if (line.ok !== true) { count.skip('refused by the game'); return; }
    if (line.auto) { count.skip('on autoplay'); return; }
    const p = prep.get(seat) ?? { pieces: new Map(), locks: [], ends: [], open: false }; prep.set(seat, p);
    const w = meaning(log.m, ps, line);
    if (w.skip) { count.skip(w.skip); return; }
    if (w.miss) { count.miss(w.miss, log, line, seat); todo.set(line, { line, seat, acts: [], off: new Set(), changed: true }); return; }
    if (w.unready) { p.open = true; count.skip('taken back'); return; }
    const e = { line, seat, acts: w.use || [], off: new Set(), diy: w.diy }; todo.set(line, e);
    if (w.thaw) { todo.delete(line); p.locks.push({ thaw: true, line, seat }); return; }
    for (const act of e.acts) {
      if (act.kind === 'field' || act.kind === 'bench') { if (!p.pieces.has(act.uid)) p.pieces.set(act.uid, []); p.pieces.get(act.uid).push({ e, act }); }
      if (act.kind === 'freeze') p.locks.push({ e, act, line, seat });
      if (act.kind === 'end') { p.ends.push({ e, act }); p.open = false; }
    }
  });
  for (const s of [...prep.keys()]) close(s);
  return todo;
}

// ---- how the match went
/** real_reward.py's game record of a seat, and the reward extract.py gives it (linear time bonus, 0.5 / 0.5) */
export function outcome(lines, seat) {
  const res = lines.filter((l) => l.k === 'result'), of = (kind) => res.findLast((l) => l.kind === kind);
  const n = 13, s = Math.min(n, res.filter((l) => l.kind === 'normal' && l.seats.find((x) => x.seat === seat)?.alive).length);
  const boss = (l) => { const gone = l ? 1 - l.hp / l.maxHp : 0, won = !!l && l.hp <= 0; return { part: won ? 1 : Math.max(0, gone), rem: won ? Math.max(0, 1 - l.clock / 120) : 0 }; };
  const fa = boss(of('boss')), hc = boss(of('hidden'));
  return { R: 5 * s * (s + 1) / (n * (n + 1)) + 10 * (fa.part + 0.5 * fa.rem) + 15 * (hc.part + 0.5 * hc.rem), HC: hc.part + 0.5 * hc.rem, rounds: s };
}

// ---- one log
/**
 * @param {string} file
 * @param {{ seats?: (line) => boolean, count?: any, sample?: (s) => void, layout?: (x) => void }} o
 *   seats: which steps (default: a person's); sample / layout: called with each
 */
export async function convertLog(file, { seats = (l) => l.src === 'human', count = counter(), sample = () => {}, layout = () => {}, seatHas = null } = {}) {
  const { C, TOK, V, DIY, B, econCands, score, fresh, snapshot, others } = await loadTools();
  // twice through: first what each action amounts to, then the states
  const lines = readLog(file), todo = plan(await openLog(file, lines), seats, count);
  const log = await openLog(file, lines), { m } = log, S = new Map(m.order.map((ps) => [ps.seat, { st: fresh(), score: null, extra: null }]));
  const by = new Map(log.head.seats.map((s) => [s.seat, s.by])), mine = seatHas ?? ((seat) => by.get(seat) === 'human');
  let fight = null, seen = false;

  /** one decision: the label among the candidates */
  function decide(ps, phase, cands, a, line, how = null) {
    const s = S.get(ps.seat), tk = TOK(m, ps, C.context(m, ps), s.st, phase, s.score, cands);
    sample({ file, line, m, ps, seat: ps.seat, round: m.round, phase, cands, tk, a, others: others(m, ps), st: { ...s.st }, outside: how === 'outside' });
  }
  function take(ps, e) {
    const s = S.get(ps.seat), { line } = e;
    if (e.diy) {
      const want = e.diy.map((id) => ({ id, ...ps.diy?.[id], tier: V.chess.includes(id) ? ps.gd.tierOf(id) : null }));
      for (const w of want.filter((x) => !DIY.tiers[x.tier] || x.tier !== 5)) count.miss('an own 6★ operator (the nets choose only 5★)', log, line, ps.seat, ps.gd.chess(w.id)?.name);
      let left = want.filter((x) => x.tier === 5);
      DIY.bring(m, ps, V, (st, cands) => {
        let a = -1;
        while (left.length && a < 0) { const w = left.shift(); a = cands.findIndex((c) => c.act.kind === 'diy' && c.act.c.charId === w.charId && c.act.c.skillIndex === w.skillIndex); if (a < 0) count.miss('an own operator the nets do not know', log, line, ps.seat, ps.gd.chess(w.id)?.name); }
        if (a < 0) a = cands.findIndex((c) => c.act.kind === 'diyStop');
        decide(ps, 'diy', cands, a, line); count.used(cands[a].act.kind, false);
        return a;
      });
      log.reset(ps.seat); return;
    }
    let moved = false;
    if (e.changed || e.off.size) s.stale = true;   // not a decision here, but the lineup is another one now
    for (const [i, act] of e.acts.entries()) {
      const half = i < e.acts.length - 1;   // of a swap: done before the other one is looked at
      if (e.off.has(act)) { if (half && !e.off.has(e.acts[i + 1])) { m.phase = 'PREP'; C.apply(m, ps, { act }); moved = true; } continue; }
      if (act.kind === 'card') {
        const cards = m.sp.cards, available = cards.filter((c) => m.spCardAvailable(c)).map((c) => c.idx), killChance = (k) => { try { return B.bountyKillChance(m, ps, k); } catch { return 0.5; } };
        const cands = C.enumerate(m, ps, C.context(m, ps), 'card', { cards, available, killChance }), a = cands.findIndex((c) => same(c.act, act));
        if (a < 0) count.miss('a card not on offer', log, line, ps.seat); else { decide(ps, 'card', cands, a, line); count.used('card', false); }
        continue;
      }
      if (!s.extra) { s.extra = { frozeThisPrep: false, fielded: new Set(), benched: new Set(), linked: new Set() }; s.st = fresh(); s.score = score(m, ps); }
      const phase = act.kind === 'offer' ? 'offer' : 'econ', links = (c) => c.act.kind !== 'link';   // nobody says which operator a trait is meant for: no label for it
      let cands = (phase === 'offer' ? C.enumerate(m, ps, C.context(m, ps), phase) : econCands(m, ps, s.extra)).filter(links), a = cands.findIndex((c) => same(c.act, act)), outside = false;
      if (a < 0 && phase === 'econ') { const full = C.enumerate(m, ps, C.context(m, ps), phase, s.extra).filter(links), b = full.findIndex((c) => same(c.act, act)); if (b >= 0) { cands = full; a = b; outside = true; } }
      if (a < 0 && half && act.kind === 'bench' && !ps.hand.includes(null)) { count.miss('a swap with a full hand', log, line, ps.seat, name(ps, act)); s.stale = true; break; }
      if (a < 0) { count.miss(`no candidate: ${act.kind}`, log, line, ps.seat, name(ps, act)); continue; }
      decide(ps, phase, cands, a, line, outside ? 'outside' : null); count.used(act.kind, outside);
      s.st.steps++;
      if (act.kind === 'refresh') s.st.refreshes++; if (act.kind === 'buy') s.st.buys++; if (act.kind === 'sell') s.st.sells++;
      if (act.kind === 'freeze') s.extra.frozeThisPrep = true;
      if (act.kind === 'field') s.extra.fielded.add(act.uid); if (act.kind === 'bench') s.extra.benched.add(act.uid);
      if (RESCORE.has(act.kind)) s.stale = true;
      if (half) { m.phase = 'PREP'; C.apply(m, ps, cands[a]); moved = true; }
    }
    if (moved) log.reset(ps.seat);
  }

  log.walk((line) => {
    if (line.k === 'round') { snapshot(m); seen = true; for (const s of S.values()) s.extra = null; }
    else if (line.k === 'step') {
      if (!seen && line.msg.t === 'g.diyBring') { snapshot(m); seen = true; }
      const e = todo.get(line), ps = log.seat(line.seat), s = S.get(line.seat);
      if (e) { if (s.stale) { s.score = score(m, ps, s.score); s.stale = false; } take(ps, e); }
    } else if (line.k === 'fight') fight = line.kind === 'unite' ? fight : { line, at: m.order.filter((ps) => mine(ps.seat)).map((ps) => [ps.seat, layoutOf(m, ps, line)]).filter(([, x]) => x) };
    else if (line.k === 'result' && fight) {
      for (const [seat, x] of fight.at) {
        const r = line.seats.find((y) => y.seat === seat); if (!r) continue;
        const boss = line.kind !== 'normal', res = boss ? [Math.min(1, 1 - line.hp / line.maxHp), line.hp <= 0 ? 1 : 0, Math.round(line.clock * 2), r.layers ?? 0, r.tempLayers ?? 0] : [Math.min(m.gd.lpCapPerRound, r.leaked ?? 0), r.leaked ?? 0, r.layers ?? 0, r.killed ?? 0, r.tempLayers ?? 0];
        layout({ file, seat, ...x, cands: [{ plan: x.best, seeds: [log.head.seed], res: [res], pos: 0 }] }); count.layouts++;
      }
      fight = null;
    }
  });
  return { log, count };
}
const name = (ps, act) => { const p = act.uid != null ? ps.find(act.uid)?.piece : act.item != null ? ps.find(act.item)?.piece : act.idx != null ? ps.shop.slots[act.idx] : null; return p ? (ps.gd.chess(p.id) || ps.gd.item(p.id))?.name || p.id : undefined; };

/** a seat's board as its battle began → build_data.py's record, without the outcome */
function layoutOf(m, ps, line) {
  if (![...ps.board.values()].some((p) => p.kind === 'chess')) return null;
  const boss = line.kind !== 'normal', best = [...ps.board].map(([k, p]) => [p.uid, k, p.dir || 'RIGHT']);
  return { match: { seed: m.seed }, src: 'log', ...genState(m, ps, boss), summons: summonInfo(ps), start: best, best };
}

export function counter() {
  const c = { used: {}, outside: {}, skipped: {}, missed: {}, layouts: 0 }, up = (o, k) => { o[k] = (o[k] || 0) + 1; };
  return Object.assign(c, {
    used(kind, out) { up(c.takes, kind); if (out) up(c.outside, kind); }, takes: {}, skip(k) { up(c.skipped, k); },
    miss(k, log, line, seat, what) { const x = c.missed[k] ??= { n: 0, examples: [] }; x.n++; if (x.examples.length < 5) x.examples.push({ log: path.basename(log.file), t: line.t, round: line.r, seat, msg: line.msg, ...(what ? { what } : {}) }); },
  });
}

// ---- numpy files
const F = new Float32Array(1), U = new Uint32Array(F.buffer);
function half(x) {
  F[0] = x; const u = U[0], s = (u >>> 16) & 0x8000, e = (u >>> 23) & 255, f = u & 0x7fffff;
  if (e === 255) return s | 0x7c00 | (f ? 512 : 0);
  let h; const k = e - 112;
  if (k >= 31) return s | 0x7c00;
  if (k <= 0) { if (k < -10) return s; const q = (f | 0x800000), d = 14 - k, r = q & ((1 << d) - 1), b = 1 << (d - 1); h = q >>> d; if (r > b || (r === b && h & 1)) h++; return s | h; }
  h = (k << 10) | (f >>> 13); const r = f & 0x1fff; if (r > 0x1000 || (r === 0x1000 && h & 1)) h++;
  return s | h;
}
const KINDS = { u1: Uint8Array, i2: Int16Array, u2: Uint16Array, i4: Int32Array, i8: BigInt64Array, f4: Float32Array, f2: Uint16Array };
export function npy(kind, values, ...shape) {
  const A = KINDS[kind], a = kind === 'f2' ? A.from(values, half) : kind === 'i8' ? A.from(values, (x) => BigInt(x)) : A.from(values);
  let h = `{'descr': '${kind === 'u1' ? '|' : '<'}${kind}', 'fortran_order': False, 'shape': (${shape.join(', ')}${shape.length === 1 ? ',' : ''}), }`;
  h += ' '.repeat(63 - ((10 + h.length) % 64)) + '\n';
  const top = Buffer.alloc(10); top.write('\x93NUMPY', 0, 'latin1'); top[6] = 1; top.writeUInt16LE(h.length, 8);
  return Buffer.concat([top, Buffer.from(h, 'latin1'), Buffer.from(a.buffer)]);
}
export function npz(arrays) {
  const parts = [], dir = []; let at = 0;
  for (const [k, b] of Object.entries(arrays)) {
    const nm = Buffer.from(`${k}.npy`), z = zlib.deflateRawSync(b), crc = zlib.crc32(b) >>> 0, core = Buffer.alloc(26);
    core.writeUInt16LE(20, 0); core.writeUInt16LE(8, 4); core.writeUInt16LE(0x21, 8); core.writeUInt32LE(crc, 10); core.writeUInt32LE(z.length, 14); core.writeUInt32LE(b.length, 18); core.writeUInt16LE(nm.length, 22);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(at, 10);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), core, nm, z); dir.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), core, tail, nm);
    at += 30 + nm.length + z.length;
  }
  const d = Buffer.concat(dir), end = Buffer.alloc(22), n = Object.keys(arrays).length;
  end.write('PK\x05\x06', 0, 'latin1'); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10); end.writeUInt32LE(d.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, end]);
}

/** samples of whole matches (each { seed, R, HC, steps: [sample …] }) → extract.py's arrays */
export function econArrays(games, DYN) {
  const st = games.flatMap((g, i) => g.steps.map((s) => [i, s])), c = st.flatMap(([, s]) => s.cands), one = (f) => st.map(([i, s]) => f(s, i)), flat = (kind, n, f) => { let k = 0; const a = new (kind === 'i' ? Int16Array : Float32Array)(n); for (const [, s] of st) { const x = f(s); a.set(x, k); k += x.length; } return a; };
  const T = one((s) => s.tk.ti.length / 12), nt = T.reduce((a, b) => a + b, 0), N = st.length, K = c.length;
  const tmu = new Int16Array(N * TM_N * TM_UNITS * TM_UI), tmf = new Float32Array(N * TM_N * TM_F);
  st.forEach(([, s], i) => (s.others || []).forEach((o, j) => { if (!o) return; o.u.forEach((r, k) => tmu.set(r, ((i * TM_N + j) * TM_UNITS + k) * TM_UI)); tmf.set(o.f, (i * TM_N + j) * TM_F); }));
  return {
    tn: npy('u1', T, N), ti: npy('i2', flat('i', nt * 12, (s) => s.tk.ti), nt, 12), tf: npy('f2', flat('f', nt * 32, (s) => s.tk.tf), nt, 32),
    kc: npy('i4', one((s) => s.cands.length), N), ct: npy('u1', c.map((x) => x.t), K), cA: npy('u2', c.map((x) => x.A), K), cB: npy('u2', c.map((x) => x.B), K), cI: npy('u2', c.map((x) => x.I), K), cY: npy('u1', c.map((x) => x.Y), K),
    cd: npy('f2', (() => { const a = new Float32Array(K * DYN); c.forEach((x, i) => a.set(x.dyn, i * DYN)); return a; })(), K, DYN), cp: npy('i2', flat('i', K * 2, (s) => Array.from(s.tk.ptr).flat()), K, 2),
    lg: npy('f4', st.flatMap(([, s]) => s.cands.map((_, i) => (i === s.a ? 0 : OTHER))), K),
    a: npy('i2', one((s) => s.a), N), logp: npy('f4', one(() => 0), N), value: npy('f4', one(() => 0), N), round: npy('i2', one((s) => s.round), N), phi: npy('f4', one(() => 0), N), game: npy('i4', one((_, i) => i), N),
    seed: npy('i8', games.map((g) => g.seed), games.length), R: npy('f4', games.map((g) => g.R), games.length), HC: npy('f4', games.map((g) => g.HC), games.length),
    tmu: npy('i2', tmu, N, TM_N, TM_UNITS, TM_UI), tmf: npy('f2', tmf, N, TM_N, TM_F),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i < 0 ? null : args.splice(i, 2)[1]; }, flag = (k) => { const i = args.indexOf(k); return i >= 0 && !!args.splice(i, 1); };
  const who = opt('--seats') || 'human', unfinished = flag('--unfinished'), [out, ...from] = args;
  if (!out || !['human', 'teammate', 'all'].includes(who)) { console.error('node live/convert.mjs <out folder> [--seats human|teammate|all] [--unfinished] [log or folder …]'); process.exit(2); }
  const files = (from.length ? from : [fileURLToPath(new URL('./logs/', import.meta.url))]).flatMap((p) => (fs.existsSync(p) && fs.statSync(p).isDirectory() ? fs.readdirSync(p).filter((f) => f.endsWith('.jsonl')).sort().map((f) => path.join(p, f)) : [p]));
  const kinds = { human: ['human'], teammate: ['teammate'], all: ['human', 'teammate', 'built-in', 'autoplay'] }[who], count = counter(), games = [], layouts = [], left = {};
  for (const file of files) {
    let lines; try { lines = readLog(file); } catch (e) { left[path.basename(file)] = e.message; continue; }
    const head = lines[0], end = lines.findLast((l) => l.k === 'end'), done = end && !end.unfinished;
    const why = head.version !== VERSION ? `version ${head.version}` : head.mode !== 'coop' ? 'a match alone' : (head.plugins || []).some((p) => p.class !== 'cosmetic') || head.rules ? 'plugins that change the game' : !done && !unfinished ? 'not finished (--unfinished takes it)' : null;
    if (why) { left[path.basename(file)] = why; continue; }
    const mine = new Map(), seatsOf = new Set(head.seats.filter((s) => kinds.includes(s.by)).map((s) => s.seat));
    await convertLog(file, { count, seats: (l) => kinds.includes(l.src), seatHas: (s) => seatsOf.has(s), layout: (x) => layouts.push(x),
      sample: (s) => { if (!mine.has(s.seat)) mine.set(s.seat, { seed: head.seed, seat: s.seat, ...outcome(lines, s.seat), steps: [] }); mine.get(s.seat).steps.push(s); } });
    games.push(...mine.values());
  }
  fs.mkdirSync(out, { recursive: true });
  const { C } = await loadTools(), steps = games.reduce((a, g) => a + g.steps.length, 0);
  if (steps) fs.writeFileSync(path.join(out, 'econ.npz'), npz(econArrays(games, C.DYN)));
  fs.writeFileSync(path.join(out, 'placement.jsonl'), layouts.map((x) => `${JSON.stringify(x)}\n`).join(''));
  const report = { logs: files.length, leftOut: left, seats: games.map((g) => ({ seed: g.seed, seat: g.seat, steps: g.steps.length, R: +g.R.toFixed(2) })), decisions: count.takes, outsideOurNetsChoices: count.outside, notForTheNet: count.skipped, noCandidate: count.missed, layouts: layouts.length };
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
  const list = (o) => Object.entries(o).map(([k, n]) => `  ${String(n?.n ?? n).padStart(5)}  ${k}`).join('\n') || '  none';
  console.log(`${files.length} logs${Object.keys(left).length ? `, left out:\n${Object.entries(left).map(([f, w]) => `  ${f}: ${w}`).join('\n')}` : ''}\n${steps} decisions of ${games.length} seats:\n${list(count.takes)}\noutside our nets' choices (used):\n${list(count.outside)}\nno candidate (not used; examples in report.json):\n${list(count.missed)}\nnot for the economy net:\n${list(count.skipped)}\n${layouts.length} layouts`);
}
