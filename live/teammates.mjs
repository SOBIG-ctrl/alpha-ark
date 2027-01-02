// The role nets as the AI seats of a dev-remake match: makeTeammates({ data, nets, gen }) → the hooks install.mjs puts on Match.
// The decisions are training/demo/upeval_ai.mjs's (attention net over the author's tokens and candidates, greedy), for several
// seats at once: each seat plays its own strategy with that strategy's net, sees its teammates (team.mjs) and gets its layout,
// summons included, from the placement generator (placement.mjs). The steps of a prep follow engine/src/coop.rs.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, REPO } from './switches.mjs';
import { snap, loadTeam, withTeam } from './team.mjs';
import { place } from './placement.mjs';

const R = (p) => import(pathToFileURL(path.join(REPO, p)).href);
const E = (p) => import(pathToFileURL(path.join(ROOT, 'training', 'econ', p)).href);
const MAX_STEPS = 160, MAX_FAILS = 12;
/** SH_EQUIP_BAN: 投机骰子 on nobody */
const EQUIP_BAN = 'chess_item_5_06';
/** SH_OFFER_LOCK: what a reward offer waiting for room holds back */
const SHOP = new Set(['refresh', 'level', 'freeze', 'buy']);

/**
 * @param {{ data: any, gen: { summons: boolean, respond: (req: any) => any }, nets: [string, string][],
 *   ops?: (charId: string, rarity: number) => { potential?: number, cultivate?: number }, onStep?: Function, log?: Function }} o
 *   nets: [band id, exported net] in the order the AI seats take them; ops: the seats' 潜能 / 练度 (default: the game's for AI seats)
 */
export async function makeTeammates({ data, gen, nets, ops = null, onStep = null, log = () => {} }) {
  const { defineBotStrategy, LEGACY_BOT } = await R('server/match/botStrategyContract.js');
  const B = await R('server/match/bot.js');
  const { boardOrder } = await R('server/match/board.js');
  const { frontOf } = await R('server/sim/dir.js');
  const { checkLoadout } = await R('shared/protocol.js');
  const C = await E('full/cands.mjs');
  const A = await E('full/attn/attn.mjs');
  const { makeDiy } = await E('full/diy.mjs');
  const { scoreLineup } = await E('score7.mjs');
  const V = C.vocab(data);
  const TOK = await A.makeTokenizer({ REPO, C, V });
  const DIY = await makeDiy({ REPO, data });
  const LOADOUT = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'loadout_v3_1_1.json'), 'utf8'));
  const NETS = new Map(nets.map(([band, file]) => [band, { net: A.loadAttn(file), team: loadTeam(file) }]));
  const tryDo = (f) => { try { return C.okR(f()); } catch { return false; } };
  const fresh = () => ({ refreshes: 0, buys: 0, sells: 0, steps: 0 });
  const enemiesOf = (wave) => (wave?.spawns || []).reduce((s, sp) => s + (sp.count || 1), 0);
  const score = (m, ps, was = null) => { try { return scoreLineup(ps.gd || m.gd, ps, { round: m.round, enemies: enemiesOf(m.wave || m.bossGroupOf?.(ps)?.wave), bossId: m.bossId, breakdown: false }); } catch { return was; } };
  /** per seat: the prep's counters and last lineup score, and a record for the log and the tests */
  const stateOf = (ps) => (ps._live ??= { st: fresh(), score: null, rounds: [], errs: [] });
  const fail = (m, ps, what, e) => { const s = `R${m.round} ${ps.bandId} ${what}: ${String(e?.message || e).slice(0, 300)}`; stateOf(ps).errs.push(s); log(s); };

  // ---- what the seats know of each other
  const snaps = new WeakMap();
  const snapshot = (m) => { snaps.set(m, new Map(m.order.map((ps) => [ps.seat, snap(ps, ps.gd || m.gd, { boardOrder, BONDS: C.BONDS, V })]))); };
  const others = (m, ps) => { const s = snaps.get(m); return s && !m.isSolo ? [1, 2, 3].map((j) => s.get((ps.seat + j) % 4) || null) : null; };

  /** the net's greedy pick among `cands` (one candidate: no forward) */
  function choose(m, ps, phase, cands, st, sc) {
    if (cands.length < 2) return 0;
    const { net, team } = NETS.get(ps.bandId), tk = TOK(m, ps, C.context(m, ps), st, phase, sc, cands);
    const { logits, value } = A.forward(withTeam(net, team, others(m, ps)), tk.ti, tk.tf, tk.ptr, cands, tk.tp);
    let a = 0;
    for (let i = 1; i < logits.length; i++) if (logits[i] > logits[a]) a = i;
    onStep?.({ m, ps, phase, cands, tk, others: others(m, ps), logits, value, a });
    return a;
  }

  // ---- the draft: the first of our strategies nobody has (ps._wantBand first: parity.mjs); its skills and modules go with it
  function pickBand(m, ps) {
    const band = [...(ps._wantBand ? [ps._wantBand] : []), ...NETS.keys()].find((b) => m.gd.bandIds().includes(b) && !m.bandTaken(b, ps.playerId));
    if (!band) return B.botPickBand(m, ps);
    setup(m, ps);
    return band;
  }
  function setup(m, ps) {
    if (ops) {
      const rar = new Map();
      for (const r of Object.values(data.chess || {})) if (typeof r?.charId === 'string' && Number.isInteger(r.rarity)) rar.set(r.charId, r.rarity);
      for (const c of data.backups?.diy?.ownedPool || []) if (!rar.has(c)) rar.set(c, data.backups.diy.operators?.[c]?.rarity ?? null);
      ps.ops = Object.freeze(Object.fromEntries([...rar].map(([c, r]) => [c, Object.freeze(ops(c, r))])));
    }
    const res = checkLoadout(LOADOUT, (id) => (ps.gd || m.gd).chess(id));
    if (res?.ok) ps.loadout = Object.freeze(Object.fromEntries(Object.entries(res.loadout).map(([id, e]) => [id, Object.freeze({ skill: e.skill, module: e.module ?? null })])));
    else fail(m, ps, 'skills', res?.detail || '?');
  }

  // ---- 选择自编
  function diyChoice(m, ps) {
    if (!snaps.has(m)) snapshot(m);
    try {
      const r = DIY.bring(m, ps, V, (st, cands) => choose(m, ps, 'diy', cands, fresh(), null));
      stateOf(ps).diy = r.rec.picks;
      return r.slots;
    } catch (e) { fail(m, ps, 'own operators', e); return []; }
  }

  // ---- 机变
  function pickCard(m, ps, cards, available) {
    const killChance = (k) => { try { return B.bountyKillChance(m, ps, k); } catch { return 0.5; } };
    const cands = C.enumerate(m, ps, C.context(m, ps), 'card', { cards, available, killChance }), S = stateOf(ps);
    return cands.length ? cands[choose(m, ps, 'card', cands, S.st, S.score)].act.idx : available[0];
  }

  // ---- a prep: the net's steps, then the built-in layout the generator starts from
  const offerBlocked = (ps) => { const open = (ps.offers[0].slots || []).filter((s) => s && !s.sold); return open.length > 0 && open.every((s) => ps.handSlot(s.kind) < 0); };
  function econCands(m, ps, extra) {
    const item = (uid) => ps.find(uid)?.piece, locked = ps.offers?.length > 0;
    return C.enumerate(m, ps, C.context(m, ps), 'econ', extra).filter(({ act }) => !(act.kind === 'sell' && item(act.uid)?.kind === 'item')
      && !(act.kind === 'equip' && item(act.item)?.id.startsWith(EQUIP_BAN)) && !(locked && SHOP.has(act.kind)));
  }
  function* prepBegin(m, ps) {
    const S = stateOf(ps);
    S.st = fresh(); S.score = score(m, ps);
    if (!ps.alive || ps.ready) return null;
    m.autoPickPersonalChoice?.(ps, 'bot');
    const rec = { r: m.round, lp: ps.lp, acts: 0, fails: 0, ms: 0 };
    S.rounds.push(rec);
    const extra = { frozeThisPrep: false, fielded: new Set(), benched: new Set(), linked: new Set() };
    while (S.st.steps < MAX_STEPS) {
      const t0 = performance.now();
      const phase = ps.offers?.length && !offerBlocked(ps) ? 'offer' : 'econ';
      const cands = phase === 'offer' ? C.enumerate(m, ps, C.context(m, ps), phase) : econCands(m, ps, extra);
      const c = cands[choose(m, ps, phase, cands, S.st, S.score)], { kind } = c.act;
      S.st.steps++;
      if (kind === 'end') break;
      rec.acts++;
      const ok = C.apply(m, ps, c);
      if (kind === 'skipOffer' || (!ok && phase === 'offer')) { ps.offers.shift(); ps.dirty?.(); }
      if (ok) {
        if (kind === 'freeze') extra.frozeThisPrep = true;
        if (kind === 'field') extra.fielded.add(c.act.uid);
        if (kind === 'bench') extra.benched.add(c.act.uid);
        if (kind === 'link') extra.linked.add(c.act.source);
        if (kind === 'refresh') S.st.refreshes++;
        if (kind === 'buy') S.st.buys++;
        if (kind === 'sell') S.st.sells++;
        if (['field', 'bench', 'sell', 'equip', 'buy', 'offer'].includes(kind)) S.score = score(m, ps, S.score);
      } else if (++rec.fails > MAX_FAILS) break;
      rec.ms = Math.max(rec.ms, performance.now() - t0);
      yield;   // the server's other work between two steps
    }
    yield* builtInLayout(m, ps);
    return null;
  }
  /** upeval_ai.mjs layoutOnly */
  function* builtInLayout(m, ps) {
    const chosen = C.boardChess(ps).map(([, p]) => p);
    if (!chosen.length) return;
    const plan = yield* B.planLayoutSteps(m, ps, chosen);
    const dirOf = (uid) => (plan?.dirs instanceof Map ? plan.dirs.get(uid) : null) ?? 'RIGHT';
    for (const p of [...ps.board.values()]) if (p?.kind === 'token') { const i = C.freeHandIdx(ps); if (i >= 0) tryDo(() => ps.move(p.uid, { area: 'hand', idx: i })); }
    for (let pass = 0, moved = true; moved && pass < 3; pass++) {
      moved = false;
      for (const p of chosen) {
        const k = plan.get(p.uid), loc = k && ps.find(p.uid); if (!loc) continue;
        if (loc.area === 'board' && loc.key === k && (loc.piece.dir || 'RIGHT') === dirOf(p.uid)) continue;
        const [row, col] = k.split(',').map(Number);
        if (tryDo(() => ps.move(p.uid, { area: 'board', row, col }, dirOf(p.uid))) && loc.key !== k) moved = true;
      }
    }
    for (const p of chosen) { const loc = ps.find(p.uid); if (loc && loc.area !== 'board' && ps.deployCount < ps.deployCap) C.apply(m, ps, { act: { kind: 'field', uid: p.uid } }); }
    C.autoLinks(m, ps);
    C.placeLinks(m, ps, frontOf);
  }
  function* prepEnd(m, ps) {
    if (!ps.alive || ps.ready) return;
    const rec = stateOf(ps).rounds.at(-1) || {};
    ps._botFaHunt = m.round;   // ECON_NOHUNT
    try { B.resolveTemp(m, ps); } catch { /* nothing waiting */ }
    const t0 = performance.now();
    try { rec.layout = place(m, ps, gen); } catch (e) { fail(m, ps, 'layout', e); }   // the built-in layout stays
    rec.layoutMs = performance.now() - t0;
    m.autoPickPersonalChoice?.(ps, 'bot');
    rec.board = C.boardChess(ps).map(([k, p]) => [p.id, k, p.dir || 'RIGHT']);
    tryDo(() => ps.setReady(true));   // refused: the match's own ready() follows
  }

  return { strategy: defineBotStrategy({ id: 'alpha-ark', base: LEGACY_BOT, pickBand, pickCard, prepBegin, prepEnd }), diyChoice, snapshot, stateOf,
    plays: (ps) => ps.isBot && (!ps.bandId || NETS.has(ps.bandId)),
    /** for convert.mjs: the same candidates, tokens and teammate input for a match put together from a log */
    tools: { B, C, TOK, V, DIY, econCands, score, fresh, snapshot, others } };
}
