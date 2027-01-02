// The layout of a seat's board: the placement generator (gen.mjs) asked for every round, as in training (engine/src/teach.rs
// gen_pick). isBoss, genState, genCheck and applyPlan are training/demo/upeval_ai.mjs's; the summons (summonInfo, realizePlan)
// follow teach.rs summon_info / realize_plan.
const DIRS = ['RIGHT', 'UP', 'DOWN', 'LEFT'];
const okR = (r) => r !== false && !(r && (r.ok === false || r.error));
const tryDo = (f) => { try { return okR(f()); } catch { return false; } };
const dirOf = (p) => p.dir || 'RIGHT';

const isBoss = (m, ps) => { const g = !m.wave && typeof m.bossGroupOf === 'function' ? m.bossGroupOf(ps) : null; return !!(g && g.wave); };
export function genState(m, ps, boss) {
  const gd = ps.gd || m.gd;
  const pieces = [];
  const diyRec = (id) => { const r = gd.chess(id); return r?.diyFor ? { rec: { bonds: r.bonds || [], position: r.position ?? null, canHitFly: !!r.canHitFly, rangeGrid: r.rangeGrid ?? null } } : null; };
  for (const [k, p] of ps.board) pieces.push(p.kind === 'chess'
    ? { uid: p.uid, id: p.id, e: gd.isGolden(p.id) ? 1 : 0, t: gd.tierOf(p.id), it: (p.items || []).map((x) => x.id), at: k, d: p.dir || 'RIGHT', ...diyRec(p.id) }
    : { uid: p.uid, id: p.id, kind: p.kind, at: k, d: p.dir || 'RIGHT' });
  for (const p of ps.hand) if (p && p.kind === 'chess') pieces.push({ uid: p.uid, id: p.id, e: gd.isGolden(p.id) ? 1 : 0, t: gd.tierOf(p.id), it: (p.items || []).map((x) => x.id), at: null, ...diyRec(p.id) });
  const bonds = {};
  for (const [b, v] of Object.entries(ps.bonds || {})) if (v && (v.count || v.layers)) bonds[b] = [v.count, v.tier, v.layers || 0];
  const wave = boss ? m.bossGroupOf(ps)?.wave : m.wave;
  const counts = {};
  for (const sp of wave?.spawns || []) { const ek = sp.key ?? sp.enemyKey; if (ek) counts[ek] = (counts[ek] || 0) + (sp.count || 1); }
  const hidden = boss && m.round === gd.hiddenRound && m.round !== gd.bossRound;
  return {
    round: m.round, boss, hidden, stage: m.stageId, bossId: hidden ? m.hiddenBossId : m.bossId, lp: ps.lp, actLayers: ps.activatedLayers(), lvl: ps.shop.level, cap: ps.deployCap, band: ps.bandId, P: null,
    pieces, bonds, layers: { ...ps.layers }, deployMap: [...ps.deployMap().entries()],
    wave: { id: wave?.templateId ?? null, enemies: counts, routes: (wave?.routes || []).map((r) => (r ? { m: r.motion, s: r.start, e: r.end, c: r.checkpoints } : null)) },
  };
}
function genCheck(ps, plan) {
  if (!Array.isArray(plan)) return 'no plan';
  const byUid = new Map([...ps.board].map(([k, p]) => [p.uid, { p, k }]));
  const seen = new Set(), occ = new Set(), where = new Map();
  for (const e of plan) {
    if (!Array.isArray(e) || e.length < 3) return 'bad entry';
    const [u, k, d] = e; const b = byUid.get(u);
    if (!b) return `${u} not on the board`;
    if (seen.has(u)) return `${u} twice`;
    if (occ.has(k)) return `${k} twice`;
    if (!DIRS.includes(d)) return `bad dir ${d}`;
    const [r, c] = String(k).split(',').map(Number);
    if (!Number.isInteger(r) || !Number.isInteger(c)) return `bad tile ${k}`;
    seen.add(u); occ.add(k); where.set(u, { k, d, r, c });
  }
  if (seen.size !== byUid.size) return 'missing pieces';
  for (const [u, w] of where) {
    const { p, k } = byUid.get(u);
    if (p.kind === 'chess') { if (!ps._legal(p, w.r, w.c)) return `${u} (${p.id}) on ${w.k}`; }
    else if (p.kind === 'token') {
      const o = p.ownerUid != null ? byUid.get(p.ownerUid) : null;
      const owner = o && o.p.kind === 'chess' ? { key: where.get(o.p.uid).k, piece: o.p, dir: where.get(o.p.uid).d } : null;
      if (!ps._legal(p, w.r, w.c, owner)) return `summon ${u} (${p.id}) on ${w.k}`;
    } else if (w.k !== k || w.d !== (p.dir || 'RIGHT')) return `${u} (${p.kind}) moved`;
  }
  return null;
}
function applyPlan(ps, plan, passes = 8) {
  for (let pass = 0; pass < passes; pass++) {
    let moved = false;
    for (const [u, k, d] of plan) {
      const loc = ps.find(u); if (!loc) continue;
      if (loc.area === 'board' && loc.key === k && (loc.piece.dir || 'RIGHT') === d) continue;
      const [r, c] = k.split(',').map(Number);
      if (tryDo(() => ps.move(u, { area: 'board', row: r, col: c }, d))) moved = true;
    }
    if (!moved) break;
  }
  return plan.every(([u, k, d]) => { const loc = ps.find(u); return loc && loc.area === 'board' && loc.key === k && (loc.piece.dir || 'RIGHT') === d; });
}

/** the seat's summons: one row per summon on the board, one per stack in the 整备区 / the overflow */
export function summonInfo(ps) {
  const out = [];
  for (const [k, p] of ps.board) if (p.kind === 'token') out.push({ uid: p.uid, id: p.id, own: p.ownerUid ?? null, n: 1, at: k, d: dirOf(p) });
  for (const [loc, row] of [['hand', ps.hand], ['temp', ps.temp]]) for (const p of row) if (p?.kind === 'token') out.push({ uid: p.uid, id: p.id, own: p.ownerUid ?? null, n: Math.max(1, p.count || 1), at: null, loc });
  return out;
}
/** every summon whose summoner is on the board back to its stack */
function liftSummons(ps) {
  const owners = new Set([...ps.board.values()].filter((p) => p.kind === 'chess').map((p) => p.uid));
  for (const [k, p] of [...ps.board]) if (p.kind === 'token' && owners.has(p.ownerUid)) { ps.board.delete(k); if (!ps._returnToken(p)) ps.board.set(k, p); }
  ps.recompute();
}
/** operators to their tiles, then each summon row ([owner, token id, tile, facing]) from its stack → null, or why not */
function layOut(ps, chess, toks) {
  liftSummons(ps);
  if (!applyPlan(ps, chess)) return 'the operators did not apply';
  for (const [own, id, k, d] of toks) {
    const s = [...ps.hand, ...ps.temp].find((p) => p?.kind === 'token' && p.ownerUid === own && p.id === id);
    const [row, col] = k.split(',').map(Number);
    if (!s || !tryDo(() => ps.move(s.uid, { area: 'board', row, col }, d))) return `summon ${id} at ${k}`;
  }
  const at = (k) => ps.board.get(k);
  if (!chess.every(([u, k, d]) => at(k)?.uid === u && dirOf(at(k)) === d)) return 'an operator moved';
  if (!toks.every(([own, id, k, d]) => at(k)?.kind === 'token' && at(k).ownerUid === own && at(k).id === id && dirOf(at(k)) === d)) return 'a summon did not stay';
  return [...ps.board.values()].filter((p) => p.kind === 'token' && toks.some((t) => t[0] === p.ownerUid)).length === toks.length ? null : 'more summons than the layout fields';
}
/** a plan that changes which summons stand on the board; a refusal puts the board back → null, or why not */
function realizePlan(ps, plan) {
  const on = new Map([...ps.board].map(([k, p]) => [p.uid, [k, p]])), owners = new Set([...on.values()].filter(([, p]) => p.kind === 'chess').map(([, p]) => p.uid));
  const chess = [], toks = [], was = { chess: [], toks: [] };
  for (const [k, p] of on.values()) { if (p.kind === 'chess') was.chess.push([p.uid, k, dirOf(p)]); else if (p.kind === 'token' && owners.has(p.ownerUid)) was.toks.push([p.ownerUid, p.id, k, dirOf(p)]); }
  const fixed = new Set([...on.values()].filter(([, p]) => p.kind !== 'chess' && !owners.has(p.ownerUid)).map(([, p]) => p.uid));
  for (const [u, k, d] of plan) {
    const p = ps.find(u)?.piece;
    if (p?.kind === 'chess' && on.has(u)) chess.push([u, k, d]);
    else if (p?.kind === 'token' && owners.has(p.ownerUid)) toks.push([p.ownerUid, p.id, k, d]);
    else if (on.has(u) && on.get(u)[0] === k && dirOf(on.get(u)[1]) === d) fixed.delete(u);
    else return `piece ${u}`;
  }
  if (fixed.size) return 'a fixed piece is missing';
  if (chess.length !== owners.size) return 'an operator is missing';
  const bad = layOut(ps, chess, toks);
  if (!bad) return null;
  const back = layOut(ps, was.chess, was.toks);
  return back ? `${bad}; not restored: ${back}` : bad;
}

/** one round's layout → { changed, ok, why } or null (nothing to lay out) */
export function place(m, ps, gen) {
  const boss = isBoss(m, ps);
  if ((!boss && !m.wave) || ![...ps.board.values()].some((p) => p.kind === 'chess')) return null;
  const state = genState(m, ps, boss);
  if (gen.summons) state.summons = summonInfo(ps);
  const start = [...ps.board].map(([k, p]) => [p.uid, k, dirOf(p)]);
  const seed = (Math.imul(m.seed ^ 0x2545f491, 2654435761) ^ Math.imul(m.round + 1, 0x9e3779b9)) >>> 0;
  const r = gen.respond({ state, seed, mode: 'b' });
  if (!Array.isArray(r?.plan)) throw new Error(`placement generator: ${JSON.stringify(r).slice(0, 200)}`);
  const plan = r.plan, sig = (plan) => plan.map(([u, k, d]) => `${u}@${k}:${d}`).sort().join(' ');
  if (sig(r.plan) === sig(start)) return { plan, changed: false, ok: true, why: r.fallback || null };
  const onBoard = new Set(start.map(([u]) => u)), named = new Set(r.plan.map(([u]) => u));
  let why;
  if (r.plan.some(([u]) => !onBoard.has(u)) || [...ps.board.values()].some((p) => p.kind === 'token' && !named.has(p.uid))) why = realizePlan(ps, r.plan);
  else { why = genCheck(ps, r.plan); if (!why && !applyPlan(ps, r.plan)) why = applyPlan(ps, start) ? 'did not apply' : 'did not apply; not restored'; }
  return { plan, changed: true, ok: !why, why: why || r.fallback || null };
}
