// The match log against the match it was written from:  node --test live/log.test.mjs   (LOG_PART=client|server|broken: one of them;
// LOG_KEEP=<folder>: the logs stay there)
// A scripted person and our three teammates play a whole match in virtual time. The person buys, sells, fields, equips, drags
// pieces about, takes things back and tries what the game refuses. Then, from the file alone:
//   every seat's board as each battle began = the board the game really had, and the units it sent to the battle
//   every state before an action = the state the game really had (the tokens and candidates made from it are the same)
//   the converter finds each of the person's decisions
// client / server: who simulates the battles (the person's browser, as in play; the browser never answers here, so the server
// takes over after its time limit). broken: a log that cannot be written leaves the match as it was.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup } from './match.mjs';
import { openLog, readLog } from './logs.mjs';
import { pack } from './recorder.mjs';
import { convertLog, counter } from './convert.mjs';

const keep = process.env.LOG_KEEP, dir = keep || fs.mkdtempSync(path.join(os.tmpdir(), 'matchlog-')), part = process.env.LOG_PART || 'all';
if (!keep) test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const notes = [], log = { dir, say: (s) => notes.push(s) };
let kept = null;
if (keep) fs.mkdirSync(dir, { recursive: true });
const live = await setup({ log, onStep: (x) => kept?.ai(x) });
const { mates: { tools: T } } = live;
const boardOf = (ps) => [...ps.board].map(([k, p]) => `${k} ${p.kind} ${p.uid} ${p.id} ${p.dir || 'RIGHT'} ${(p.items || []).map((x) => x.id)} ${p.ownerUid ?? ''}`).sort();
const unitsOf = (o) => (o.players || []).map((p) => [p.seat, p.units.map((u) => `${u.row},${u.col} ${u.kind} ${u.uid} ${u.chessId || u.tokenId} ${u.dir} ${(u.items || []).map((x) => x.id ?? x)}`).sort()]);
const print = (cands) => cands.filter((c) => c.act.kind !== 'link').map((c) => [c.t, c.A, c.B, c.I, c.Y, ...c.dyn].map((x) => +x.toFixed(5)).join()).join('\n');
/** the tokens' values, but for what a teammate knows and its log does not say: how many steps it has taken (giving up a reward and
 * naming a trait's target are steps, and no calls of the game), and at a card the score its lineup had before it was laid out */
const values = (tf, phase) => [...tf].map((v, i) => (i === 15 || (phase === 'card' && i >= 18 && i < 22) ? 0 : +v.toFixed(5))).join();
/** everything the net would see of a state, without the prep's own counters */
const seen = (m, ps) => { const tk = T.TOK(m, ps, T.C.context(m, ps), T.fresh(), 'econ', T.score(m, ps), []); return JSON.stringify([[...tk.ti], [...tk.tf], tk.tp && [...tk.tp], ps.find ? T.others(m, ps) : null].slice(0, 3)); };

/** the person: a little of everything, every prep */
function person(m, rec) {
  const ps = m.players.get('ai_0'), rnd = live.rng.createRng(live.rng.deriveSeed(m.seed, 'person'));
  const say = (msg) => { const before = { seen: m.phase === 'PREP' ? seen(m, ps) : null, r: m.round, msg }; const res = m.handle(ps.playerId, msg); rec.did.push({ ...before, ok: !res?.error }); return !res?.error; };
  const free = () => { const out = []; for (const [k] of ps.deployMap()) if (!ps.board.has(k)) out.push(k.split(',').map(Number)); return out; };
  const put = (uid) => { for (const [row, col] of rnd.pick ? free().sort(() => rnd() - 0.5) : free()) if (say({ t: 'g.move', uid, to: { area: 'board', row, col }, dir: 'RIGHT' })) return true; return false; };
  const hole = () => ps.hand.findIndex((x) => x == null), bench = () => ps.hand.filter((p) => p?.kind === 'chess'), up = () => [...ps.board.values()].filter((p) => p.kind === 'chess');
  const rewards = () => { for (let i = 0; ps.offers.length && i < 6; i++) if (!say({ t: 'g.reward', idx: i % ps.offers[0].slots.length })) { const p = bench()[0]; if (p) say({ t: 'g.sell', uid: p.uid }); } };
  function prep() {
    if (ps.personalChoice) say({ t: 'g.choice', idx: 0, choiceId: ps.personalChoice.id });
    rewards();
    if (m.round % 2 === 0) say({ t: 'g.levelUp' });
    say({ t: 'g.buy', slot: 99 });
    for (let turn = 0; turn < 3; turn++) {
      ps.shop.slots.forEach((s, i) => { if (s && !s.sold && ps.priceOf(s) <= ps.funds) say({ t: 'g.buy', slot: i }); });
      for (const p of bench()) if (ps.deployCount < ps.deployCap) put(p.uid);
      if (ps.funds > 3) say({ t: 'g.refresh' });
    }
    const gear = ps.itemCards().filter((p) => ps.gd.item(p.id)?.itemType === 'EQUIP');
    for (const it of gear) { const on = up().find((p) => (p.items?.length || 0) < 2); if (on) say({ t: 'g.equip', itemUid: it.uid, targetUid: on.uid }); }
    const [a, b] = up(), h = bench()[0];
    if (a && hole() >= 0) { const at = ps.find(a.uid).key.split(',').map(Number); say({ t: 'g.move', uid: a.uid, to: { area: 'hand', idx: hole() } }); say({ t: 'g.move', uid: a.uid, to: { area: 'board', row: at[0], col: at[1] }, dir: 'UP' }); }   // down and up again
    if (h && b) { const at = ps.find(b.uid).key.split(',').map(Number); say({ t: 'g.move', uid: h.uid, to: { area: 'board', row: at[0], col: at[1] }, dir: 'LEFT' }); }   // onto another: a swap
    for (let i = 0; i < 4 && up().length; i++) { const p = up()[Math.floor(rnd() * up().length)], t = free()[i * 3]; if (t) say({ t: 'g.move', uid: p.uid, to: { area: 'board', row: t[0], col: t[1] }, dir: 'DOWN' }); }   // dragging about
    if (m.round % 3 === 0) { say({ t: 'g.freeze' }); say({ t: 'g.freeze' }); } else if (m.round % 3 === 1 && !ps.shop.frozen) say({ t: 'g.freeze' });
    if (bench().length > 3) say({ t: 'g.sell', uid: bench()[0].uid });
    const spare = ps.itemCards()[0]; if (spare && m.round > 5) say({ t: 'g.sell', uid: spare.uid });
    for (let i = 0; i < 8 && ps.tempBlocksReady; i++) { const p = ps.tempPieces()[0]; if (!p || !say({ t: 'g.sell', uid: p.uid })) say({ t: 'g.destroy', uid: p?.uid }); }
    rewards();   // from merging and items
    if (m.round === 2) { say({ t: 'g.ready', ready: true }); if (m.phase === 'PREP') say({ t: 'g.ready', ready: false }); }
    if (m.phase === 'PREP' && !say({ t: 'g.ready', ready: true })) m.handle(ps.playerId, { t: 'g.autoplay', on: true });
  }
  let done = -1;
  const step = () => {
    if (m.ended || m.disposed) return;
    if (m.phase === 'INFO_CHECK' && !ps.infoReady) say({ t: 'g.infoReady', setupRevision: m.setupRevision });
    else if (m.phase === 'BAND_DRAFT' && m.draftTurn() === ps.playerId) say({ t: 'g.band', bandId: 'band_bonus' });
    else if (m.phase === 'CUSTOM_CHECK' && ps.diyBring == null) { const all = Object.keys(ps.diy); if (!say({ t: 'g.diyBring', slots: all })) say({ t: 'g.diyBring', slots: all.filter((id) => !m._diyBannedSlots(ps).includes(id)) }); }
    else if (m.phase === 'SP_DRAFT' && m.spTurn() === ps.playerId) { const c = m.sp.cards.find((x) => m.spCardAvailable(x)); if (c) say({ t: 'g.choice', idx: c.idx }); }
    else if (m.phase === 'PREP' && ps.alive && !ps.ready && done !== m.round) { done = m.round; m.handle(ps.playerId, { t: 'g.peek', open: false }); prep(); }
    m.sched.setTimeout(step, 50);
  };
  m.sched.setTimeout(step, 10);
}

/** what the game really had, kept beside the log: the boards and units of every battle, the state before every action */
function witness(m, rec) {
  const P = live.Match.prototype, Game = Object.getPrototypeOf(P), undo = [];
  for (const [k, kind] of [['startCombat', () => 'normal'], ['startUnite', () => 'unite'], ['startFinalAssault', (h) => (h ? 'hidden' : 'boss')]]) {
    const was = Game[k]; undo.push(() => { Game[k] = was; });
    Game[k] = function (...a) { if (this === m) rec.fights.push({ kind: kind(...a), r: this.round, boards: this.order.map(boardOf), units: new Map() }); rec.open = this === m; try { return was.apply(this, a); } finally { rec.open = false; } };
  }
  for (const [k, of] of [['_ccField', (f) => ({ ...f.opts, fieldId: f.fieldId })], ['newBattle', (o) => o]]) { const was = Game[k]; undo.push(() => { Game[k] = was; }); Game[k] = function (x) { if (this === m && rec.open) { const o = of(x); if (!rec.fights.at(-1).units.has(o.fieldId)) rec.fights.at(-1).units.set(o.fieldId, unitsOf(o)); } return was.call(this, x); }; }
  const fin = Game._finishFinal; undo.push(() => { Game._finishFinal = fin; });
  Game._finishFinal = function (hidden, of) { if (this === m) rec.bosses.push(Math.max(...this.fields.map((f) => of(f).time)) / 2); return fin.call(this, hidden, of); };   // the battles' own time, at 2×
  return () => undo.forEach((f) => f());
}
/** own operators of the person: two 5★ of which the nets know one, and a 6★ */
function ownOperators() {
  const [five, six] = [5, 6].map((t) => T.DIY.tiers[t]), known = five.cands.find((c) => !c.proto), other = T.DIY.SD.diyPool(5, { data: live.data, kitted: undefined });
  const strange = (live.data.backups.diy.ownedPool || []).find((c) => other.includes(c) && !five.cands.some((x) => x.charId === c));
  return { [five.slots[0]]: known.pick, ...(strange ? { [five.slots[1]]: { charId: strange, skillIndex: 0, uniEquipId: null } } : {}), [six.slots[0]]: six.cands.find((c) => !c.proto && c.charId !== known.charId).pick };
}

async function whole(seed, clientCombat) {
  const rec = { did: [], fights: [], ai: [], bosses: [] };
  kept = { ai: (x) => rec.ai.push({ seat: x.ps.seat, r: x.m.round, phase: x.phase, kind: x.cands[x.a].act.kind, cands: print(x.cands), ti: [...x.tk.ti].join(), tf: values(x.tk.tf, x.phase), others: JSON.stringify(x.others?.map((o) => o && [o.u, [...o.f]])) }) };
  const t0 = Date.now(); let off = null;
  const r = await live.play(seed, (m) => { off = witness(m, rec); person(m, rec); }, { people: 1, opts: { clientCombat, botRehearsal: 0 }, diy: ownOperators() });
  assert.ok(r.m.players.get('ai_0').diyBring.length, 'the person brought operators of their own');
  off(); kept = null;
  await new Promise((ok) => setTimeout(ok, 500));
  const cost = r.m.matchLog?.cost, file = fs.readdirSync(dir).map((f) => path.join(dir, f)).find((f) => readLog(f)[0].seed === seed);
  console.log(`seed ${seed}, battles by the ${clientCombat ? 'browser' : 'server'}: R${r.m.round} ${r.end?.victory ? 'won' : 'lost'}, ${((Date.now() - t0) / 1000).toFixed(0)} s; log ${(fs.statSync(file).size / 2 ** 20).toFixed(1)} MB, ${cost.n} calls, mean ${(cost.ms / cost.n).toFixed(2)} ms, slowest ${cost.max.toFixed(1)} ms`);
  assert.deepEqual(r.errors, []); assert.deepEqual(notes, []);
  return { ...r, rec, file };
}

async function check({ rec, file, m: real }) {
  // ---- boards
  const back = await openLog(file); let i = 0, steps = 0;
  const people = rec.did.filter((x) => x.msg.t !== 'g.peek');
  back.walk((line) => {
    if (line.k === 'fight') {
      const was = rec.fights[i++];
      assert.equal(line.kind, was.kind); assert.equal(line.r, was.r);
      assert.deepEqual(back.m.order.map(boardOf), was.boards, `the boards before the ${was.kind} battle of round ${was.r}`);
      assert.deepEqual(line.fields.map((f) => [f.fieldId, unitsOf(f)]), [...was.units], `the units of the ${was.kind} battle of round ${was.r}`);
      for (const f of line.fields) assert.ok(f.spawns.length && (f.routes || line.fields.find((x) => x.fieldId === f.routesOf)?.routes)?.length, 'enemies and routes');
    }
    if (line.k === 'step' && line.src === 'human' && line.msg.t !== 'g.autoplay') {
      const was = people[steps++];
      assert.deepEqual(line.msg, JSON.parse(JSON.stringify(was.msg))); assert.equal(line.ok, was.ok); assert.equal(line.r, was.r);
      if (was.seen) assert.equal(seen(back.m, back.seat(0)), was.seen, `the state before ${JSON.stringify(was.msg)} in round ${was.r}`);
    }
  });
  assert.equal(i, rec.fights.length); assert.equal(steps, people.length);
  const end = back.lines.at(-1); assert.equal(end.k, 'end'); assert.equal(end.victory, real.outcome.victory); assert.equal(end.hiddenCleared, real.outcome.hiddenCleared); assert.equal(end.log.errors, 0);
  const results = back.lines.filter((l) => l.k === 'result'); assert.equal(results.length, rec.fights.filter((f) => f.kind !== 'unite').length);
  const clocks = results.filter((l) => l.kind !== 'normal').map((l) => l.clock);
  assert.equal(clocks.length, rec.bosses.length); clocks.forEach((t, j) => assert.ok(t > 5 && Math.abs(t - rec.bosses[j]) < 1.5, `boss seconds ${t}, the battle says ${rec.bosses[j]}`));
  console.log(`boss seconds ${clocks}, in the battles ${rec.bosses.map((t) => t.toFixed(1))}`);
  // ---- the teammates' decisions: the converter must arrive at the very inputs their nets had
  const mine = [1, 2, 3].map((seat) => rec.ai.filter((x) => x.seat === seat)), at = [0, 0, 0]; let same = 0;
  await convertLog(file, { seats: (l) => l.src === 'teammate', seatHas: () => false, sample: (s) => {
    const kind = s.cands[s.a].act.kind; if (s.cands.length < 2 || kind === 'end') return;
    const list = mine[s.seat - 1]; let x;
    do x = list[at[s.seat - 1]++]; while (x && !(x.r === s.round && x.phase === s.phase && x.kind === kind));
    assert.ok(x, `the log has a ${kind} of seat ${s.seat} in round ${s.round} that the net did not choose`);
    assert.equal(print(s.cands), x.cands, `candidates, round ${s.round}, ${kind}`);
    const ti = [...s.tk.ti].join(); assert.equal(ti, x.ti, `tokens, round ${s.round}, ${kind}`);
    assert.equal(values(s.tk.tf, s.phase), x.tf, `token values, round ${s.round}, ${kind}`);
    assert.equal(JSON.stringify(s.others?.map((o) => o && [o.u, [...o.f]])), x.others, 'teammates'); same++;
  } });
  // ---- the person's
  const count = counter(), samples = [], layouts = [];
  await convertLog(file, { count, sample: (s) => samples.push(s), layout: (x) => layouts.push(x) });
  const missed = Object.fromEntries(Object.entries(count.missed).map(([k, v]) => [k, v.n]));
  console.log(`${i} battles and ${steps} actions of the person put together again; ${same} decisions of the teammates with the same inputs as in the match;\nthe person: ${samples.length} decisions ${JSON.stringify(count.takes)}, outside ${JSON.stringify(count.outside)}, not matched ${JSON.stringify(missed)}, left out ${JSON.stringify(count.skipped)}; ${layouts.length} layouts`);
  assert.ok(same > 300); assert.ok(samples.length > 100); 
  assert.equal(count.takes.offer || 0, people.filter((x) => x.msg.t === 'g.reward' && x.ok).length, 'every reward taken is a decision');
  for (const s of samples) assert.ok(s.a >= 0 && s.a < s.cands.length);
  assert.deepEqual(Object.keys(missed).filter((k) => k.startsWith('no candidate')), []);
  assert.equal(layouts.length, results.length);
  for (const x of layouts) { const tiles = new Set(x.deployMap.map(([k]) => k)), ops = new Set(x.pieces.filter((p) => !p.kind).map((p) => p.uid)); assert.ok(x.best.every(([u, k]) => !ops.has(u) || tiles.has(k)), 'operators stand on tiles one can deploy on'); }
  for (const x of layouts) { const was = rec.fights.find((f) => f.r === x.round && f.kind !== 'unite'); assert.deepEqual(x.best.map(([u, k, d]) => `${u} ${k} ${d}`).sort(), was.boards[0].map((s) => { const [k, , u, , d] = s.split(' '); return `${u} ${k} ${d}`; }).sort()); }
}

if (part === 'all' || part === 'client') test('a match whose battles the browser simulates', { timeout: 600000 }, async () => check(await whole(73000001, true)));
if (part === 'all' || part === 'server') test('a match whose battles the server simulates', { timeout: 600000 }, async () => check(await whole(73000002, false)));

if (part === 'all' || part === 'broken') test('no log, a log, and logs that fail: the same match', { timeout: 300000 }, async () => {
  const short = async (people, upset) => {
    notes.length = 0; let back = null;
    const r = await live.play(73000003, (m) => {
      if (people) person(m, { did: [] });
      back = upset?.(m);
      const stop = () => { if (m.round >= 3 && m.phase === 'PREP') m.finish({ victory: false, reason: 'test' }); else if (!m.ended) m.sched.setTimeout(stop, 20); }; m.sched.setTimeout(stop, 20);
    }, { people, opts: { botRehearsal: 0 } });
    await new Promise((ok) => setTimeout(ok, 400)); back?.();
    assert.deepEqual(r.errors, []); assert.equal(r.m.round, 3);
    return { notes: [...notes], had: !!r.m.matchLog, state: r.m.order.map((ps) => JSON.stringify([pack(ps.hand), pack(ps.board), ps.funds, ps.lp, pack(ps.shop), ps.bonds])), draws: [r.m.rngMeta(), r.m.rngShop()] };
  };
  const patch = (o, k, f) => { const was = o[k]; o[k] = f(was); return () => { o[k] = was; }; };
  const P = Object.getPrototypeOf(live.Match.prototype);
  const logged = await short(1);
  assert.ok(logged.had); assert.deepEqual(logged.notes, []);
  const off = await short(1, (m) => { m.start = P.start; });   // the game's own start: no log
  assert.equal(off.had, false); assert.deepEqual([off.state, off.draws], [logged.state, logged.draws], 'the log changes nothing');
  const full = await short(1, () => { let n = 0; return patch(fs, 'write', (was) => (fd, b, off, len, at, done) => (++n > 1 ? setImmediate(done, Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })) : was(fd, b, off, Math.min(len, 100), at, done))); });   // the disk takes a piece of the first write, then is full
  assert.match(full.notes.join(), /the match log stopped .*ENOSPC/); assert.deepEqual([full.state, full.draws], [logged.state, logged.draws]);
  const shut = await short(1, () => patch(fs.promises, 'mkdir', () => async () => { throw new Error('EACCES: permission denied'); }));
  assert.match(shut.notes.join(), /EACCES/); assert.deepEqual([shut.state, shut.draws], [logged.state, logged.draws]);
  const odd = await short(1, (m) => { Object.defineProperty(m.players.get('ai_1'), 'surprise', { enumerable: true, configurable: true, get() { throw new Error('a field that cannot be read'); } }); });
  assert.match(odd.notes.join(), /cannot be read/); assert.deepEqual([odd.state, odd.draws], [logged.state, logged.draws]);
});
