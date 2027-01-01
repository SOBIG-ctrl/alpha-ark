// Battles of sh_env's co-op matches on a checkout of the web remake, as its own server steps them (SH_REMAKE_BATTLES, engine/src/remake.rs).
// One request per line on stdin, one answer per line on stdout:
//   { op: 'field', spec, seed, fieldId }                                        → { res, ticks, errors }
//   { op: 'boss', fields: [{ spec, seed, fieldId }], pool, lp, start, scale, drain } → { res: [per field], ticks, kill, pool, lp, errors }
//     every field on one SharedBossPool, stepped together; leaks and 扣除目标生命 cost the team LP (match/bossRounds.js), and from `start` real
//     seconds on `drain` LP a second (gamedata.js bossOvertimeDue; `scale` field seconds to a real one)
//   usage: SP_REPO=<checkout> node remake_battles.mjs --version act3autochess@V3_1_2
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const REPO = process.env.SP_REPO;
if (!REPO) throw new Error('SP_REPO: a Stronghold-Protocol checkout');
const R = (p) => pathToFileURL(`${REPO}/${p}`).href;
for (const k of ['log', 'info', 'warn', 'debug']) console[k] = (...a) => process.stderr.write(`${a.join(' ')}\n`);
await import(R('tools/versions/runtime.mjs'));
const { getData } = await import(R('server/data.js'));
const { DataSource } = await import(R('server/sim/simdata.js'));
const { Battle } = await import(R('server/sim/Battle.js'));
const { SharedBossPool } = await import(R('server/match/finalAssault.js'));
const data = new DataSource(getData({ log: { warn() {}, error() {}, info() {} } }), null);
const HARD_CAP_SECONDS = 3700;
const battle = (f, more) => new Battle({ resourceNumbers: false, data, content: 'full', logger: {}, quiet: true, ...f.spec, ...more, seed: f.seed, fieldId: f.fieldId });
const errorsOf = (bs) => bs.flatMap((b) => (b.errors || []).map((e) => `${e.label}|${e.who}|${e.message}`)).slice(0, 5);

function field(q) {
  const b = battle(q), cap = Math.ceil(HARD_CAP_SECONDS / b.dt);
  let t = 0;
  while (!b.finished && t < cap) { b.step(); t++; }
  if (!b.finished) b.forceEnd('timeout');
  return { res: b.result(), ticks: t, errors: errorsOf([b]) };
}

function boss(q) {
  const pool = new SharedBossPool(q.pool);
  let lp = q.lp, applied = 0, kill = null, t = 0;
  const lose = (n) => { const x = Number(n); if (Number.isFinite(x) && x > 0) lp = Math.max(0, lp - x); };
  const bs = q.fields.map((f) => {
    const b = battle(f, { timeLimit: Infinity, sharedBoss: pool });
    b.on('enemyLeak', (c) => { const e = c && c.enemy; if (e) lose(Number.isFinite(e.lpr) && e.lpr >= 0 ? e.lpr : 1); }, { priority: -1000, owner: 'match' });
    b.on('lpLoss', (c) => lose(c && c.amount), { priority: -1000, owner: 'match' });
    return b;
  });
  const dt = bs[0].dt, cap = Math.ceil(HARD_CAP_SECONDS / dt);
  while (t < cap && bs.some((b) => !b.finished)) {
    t++;
    for (const b of bs) if (!b.finished) b.step();
    if (pool.hp <= 0 && kill == null) kill = t;
    const over = (t * dt) / q.scale - q.start, due = over >= 1 ? Math.floor(over) * q.drain : 0;
    if (due > applied) { lose(due - applied); applied = due; }
    if (lp <= 0 && pool.hp > 0) for (const b of bs) if (!b.finished) b.forceEnd('forced');
  }
  for (const b of bs) if (!b.finished) b.forceEnd('timeout');
  return { res: bs.map((b) => b.result()), ticks: t, dt, kill, pool: Math.max(0, pool.hp), lp, errors: errorsOf(bs) };
}

const chunk = Buffer.allocUnsafe(1 << 20);
let held = [];
for (;;) {
  let n;
  try { n = fs.readSync(0, chunk, 0, chunk.length, null); } catch (e) { if (e.code === 'EAGAIN') { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1); continue; } if (e.code === 'EOF') break; throw e; }
  if (!n) break;
  let from = 0;
  for (let i = chunk.indexOf(10, 0); i >= 0 && i < n; i = chunk.indexOf(10, from)) {
    held.push(Buffer.from(chunk.subarray(from, i)));
    const line = Buffer.concat(held).toString('utf8'); held = []; from = i + 1;
    let a;
    try { const q = JSON.parse(line); a = q.op === 'boss' ? boss(q) : field(q); } catch (e) { a = { fail: String(e?.stack || e).slice(0, 2000) }; }
    const out = Buffer.from(`${JSON.stringify(a)}\n`);
    for (let w = 0; w < out.length;) { try { w += fs.writeSync(1, out, w); } catch (e) { if (e.code !== 'EAGAIN') throw e; } }
  }
  if (from < n) held.push(Buffer.from(chunk.subarray(from, n)));
}
