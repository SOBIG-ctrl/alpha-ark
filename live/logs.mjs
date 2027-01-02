// Reading the match logs (recorder.mjs) back: readLog(file) → its lines; openLog(file) → the match put together again from
// them, a real Match and PlayerStates of the remake holding exactly what the log says, at any line.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO } from './switches.mjs';
import { FORMAT, V, unpack } from './recorder.mjs';

const R = (p) => import(pathToFileURL(path.join(REPO, p)).href);
const quiet = { info() {}, debug() {}, warn() {}, error() {} };

/** the lines of a log; a last line cut short (the process was killed) is left out */
export function readLog(file) {
  const out = [], rows = fs.readFileSync(file, 'utf8').split('\n');
  rows.forEach((s, i) => { if (!s) return; try { out.push(JSON.parse(s)); } catch (e) { if (i < rows.length - 1) throw new Error(`${file}: line ${i + 1} cannot be read: ${e.message}`); } });
  if (out[0]?.format !== FORMAT || out[0].v !== V) throw new Error(`${file}: not a match log of this version`);
  return out;
}

/** the remake's own classes on a log's version; once per process (the version is chosen before its data is loaded) */
let game = null;
export async function loadGame(version) {
  if (game && game.version !== version) throw new Error(`one version per run: ${game.version}, not ${version}`);
  if (!game) {
    process.argv.push('--version', version);
    await R('tools/versions/runtime.mjs');
    const { getData } = await R('server/data.js'), { Match } = await R('server/match/Match.js'), { VirtualScheduler } = await R('server/match/scheduler.js');
    const { diyGameData, DiyStock } = await R('server/match/player/diy.js');
    game = { version, data: getData({ log: quiet }), Match, VirtualScheduler, diyGameData, DiyStock };
  }
  return game;
}

/**
 * The match of a log. walk(f) calls f(line) for every line with the match as it stood then (for an action: before it); f may
 * play on with m and its seats, and reset(seat) puts a seat back.
 */
export async function openLog(file, lines = readLog(file)) {
  const head = lines[0], { data, Match, VirtualScheduler, diyGameData, DiyStock } = await loadGame(head.version);
  const m = new Match({ roomCode: 'LOG', mode: head.mode, difficulty: head.difficulty, modeId: head.modeId, seed: head.seed, data, rules: head.rules ?? undefined, scheduler: new VirtualScheduler(),
    seats: head.seats.map(({ seat, playerId, by }) => ({ seat, playerId, name: `seat ${seat}`, isBot: by !== 'human' && by !== 'autoplay', connected: true })), log: quiet, send: () => true, broadcast() {}, onEnd() {} });
  const seat = (i) => m.order.find((ps) => ps.seat === Number(i)), said = new Map(m.order.map((ps) => [ps.seat, new Map()]));
  const put = (ps, k, v) => {
    if (v?.$gone) { delete ps[k]; return; }
    const x = unpack(v);
    if (k === 'diyStock') { ps[k] = new DiyStock(); ps[k].entries = x.entries; } else ps[k] = x;
    if (k === '_diyRecords') ps.gd = x.size ? diyGameData(m.gd, x) : m.gd;
  };
  const fresh = (ps) => { ps._deployMap = null; ps._deployField = undefined; ps._legalityStale = false; };
  const reset = (i) => { const ps = seat(i); for (const [k, v] of said.get(ps.seat)) put(ps, k, v); fresh(ps); };
  function apply(line) {
    m.round = line.r; m.phase = line.ph;
    for (const [k, v] of Object.entries(line.m || {})) { const x = unpack(v); if (k === 'pool') m.pool.entries = x; else if (k === 'itemDebt') m.itemPool.debt = x; else m[k] = x; }
    for (const [i, c] of Object.entries(line.s || {})) for (const [k, v] of Object.entries(c)) { said.get(Number(i)).set(k, v); put(seat(i), k, v); }
    if (line.s || line.m) for (const ps of m.order) fresh(ps);
  }
  return { file, lines, head, data, m, seat, reset, walk(f) { for (const line of lines) { apply(line); f(line); } } };
}
