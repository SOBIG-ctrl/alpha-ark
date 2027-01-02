// The real server, a person's connection and three AI seats:  node --test live/server.test.mjs
// 1. real time: a room of 联合模拟 终极模拟 on 规程 3.1.2 to the first prep; the AI seats hold our strategies and are ready soon
// 2. 规程 3.1.1: the room opens, without our teammates
// 3. two people and a cosmetic plugin
// 4. sped up: the person's seat on autoplay (the game's own bot), the match to its end, no error in the log (about two minutes)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO, startWithTeammates } from './start.mjs';
import { readLog } from './logs.mjs';

const { TestClient } = await import(pathToFileURL(path.join(REPO, 'test', 'helpers', 'wsClient.js')).href);
const OURS = ['band_amedic', 'band_amiya', 'band_weakness'];

async function room(log, matchHost, version = 'act3autochess@V3_1_2') {
  process.env.LIVE_LOG = log; process.env.LIVE_LOGS = path.join(path.dirname(log), 'logs');
  const srv = await startWithTeammates({ port: 0, host: '127.0.0.1', quiet: true, assetIndex: false, studio: false, matchHost });
  const c = await TestClient.connect(`ws://127.0.0.1:${srv.port}/ws`), me = await c.hello('Player');
  const ask = async (msg, ms) => { const r = await c.request(msg, ms); assert.equal(r.t, 'ok', `${msg.t}: ${JSON.stringify(r)}`); return r; };
  await ask({ t: 'room.create', mode: 'coop', difficulty: 'ABYSS', version });
  const r = [...srv.lobby.rooms.values()][0];
  await ask({ t: 'room.contentReady', cs: r.content.cs });
  for (let i = 0; i < 3; i++) await ask({ t: 'room.addBot' });
  return { srv, c, me, ask, close: async () => { await c.terminate(); await srv.close(); } };
}
/** the match log of a closed room: there is one, all of it can be read */
const logOf = (log) => { const d = path.join(path.dirname(log), 'logs'), f = fs.readdirSync(d); assert.equal(f.length, 1); return readLog(path.join(d, f[0])); };
const tmp = (name) => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mates-')), name);

test('a person and our three teammates reach the first prep', { timeout: 120000 }, async () => {
  const log = tmp('a.log'), { c, me, ask, close } = await room(log, {});
  try {
    await ask({ t: 'room.start' }, 60000);
    await c.waitFor('m.public', (p) => p.phase === 'INFO_CHECK', 60000);
    await ask({ t: 'g.infoReady' });
    await c.waitFor('m.public', (p) => p.phase === 'BAND_DRAFT' && p.draft.turn === me.playerId, 30000);
    await ask({ t: 'g.band', bandId: 'band_bonus' });
    await c.waitFor('m.public', (p) => p.phase === 'CUSTOM_CHECK', 30000);
    await ask({ t: 'g.diyBring', slots: [] });
    const t0 = Date.now();
    await c.waitFor('m.public', (p) => p.phase === 'PREP', 60000);
    const t1 = Date.now(), p = await c.waitFor('m.public', (x) => x.phase === 'PREP' && x.players.filter((y) => y.isBot).every((y) => y.ready), 60000);
    console.log(`the prep came after ${t1 - t0} ms, the AI seats were ready ${Date.now() - t1} ms later`);
    assert.deepEqual(p.players.filter((y) => y.isBot).map((y) => y.bandId).sort(), [...OURS].sort());
    assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /error|problem/);
  } finally { await close(); }
  // the person leaves in round 1: what happened until then is in the log
  const lines = logOf(log), did = (src) => lines.filter((l) => l.k === 'step' && l.src === src);
  assert.equal(lines[0].k, 'head'); assert.deepEqual(lines[0].seats.map((s) => s.by).sort(), ['human', 'teammate', 'teammate', 'teammate']);
  assert.deepEqual(did('human').map((l) => l.msg.t), ['g.infoReady', 'g.band', 'g.diyBring']);
  assert.ok(did('teammate').some((l) => l.msg.t === 'g.buy'));
});

test('a room of another version keeps the built-in AI', { timeout: 120000 }, async () => {
  const log = tmp('c.log'), { c, me, ask, close } = await room(log, {}, 'act3autochess@V3_1_1');
  try {
    await ask({ t: 'room.start' }, 60000);
    await c.waitFor('m.public', (p) => p.phase === 'INFO_CHECK', 60000);
    await ask({ t: 'g.infoReady' });
    await c.waitFor('m.public', (p) => p.phase === 'BAND_DRAFT' && p.draft.turn === me.playerId, 30000);
    assert.equal(fs.existsSync(log), false, 'the teammates were not loaded');
  } finally { await close(); }
});

test('two people, a cosmetic plugin: our teammates play and the prep has no time limit', { timeout: 120000 }, async () => {
  const dir = path.join(REPO, 'plugins', 'live-test-cosmetic'); fs.cpSync(path.join(REPO, 'plugins', '_template', 'cosmetic'), dir, { recursive: true });
  const log = tmp('d.log'); let r = null, mate = null;
  try {
    r = await room(log, {}); const { srv, c, me, ask } = r, rm = [...srv.lobby.rooms.values()][0];
    await ask({ t: 'room.removeBot', seat: 3 });
    mate = await TestClient.connect(`ws://127.0.0.1:${srv.port}/ws`); const you = await mate.hello('Friend');
    const also = async (msg) => { const x = await mate.request(msg, 20000); assert.equal(x.t, 'ok', `${msg.t}: ${JSON.stringify(x)}`); };
    await also({ t: 'room.join', code: rm.code });
    await ask({ t: 'room.setPlugins', plugins: [{ id: 'live-test-cosmetic' }] });
    assert.deepEqual(rm.content.plugins.map((x) => x.id), ['live-test-cosmetic']);
    for (const f of [ask, also]) await f({ t: 'room.contentReady', cs: rm.content.cs });
    await also({ t: 'room.ready', ready: true });
    await ask({ t: 'room.start' }, 60000);
    await c.waitFor('m.public', (p) => p.phase === 'INFO_CHECK', 60000);
    for (const f of [ask, also]) await f({ t: 'g.infoReady' });
    const turn = async (who, f, band) => { await c.waitFor('m.public', (p) => p.phase === 'BAND_DRAFT' && p.draft.turn === who.playerId, 30000); await f({ t: 'g.band', bandId: band }); };
    await Promise.all([turn(me, ask, 'band_price'), turn(you, also, 'band_emperor')]);   // in whichever order the draft has them
    await c.waitFor('m.public', (p) => p.phase === 'CUSTOM_CHECK', 60000);
    for (const f of [ask, also]) await f({ t: 'g.diyBring', slots: [] });
    const p = await c.waitFor('m.public', (x) => x.phase === 'PREP' && x.players.filter((y) => y.isBot).every((y) => y.ready), 60000);
    assert.ok(!p.deadline, `no time limit, got ${p.deadline}`);
    assert.ok(p.players.filter((y) => y.isBot).every((y) => OURS.includes(y.bandId)), p.players.map((y) => y.bandId).join());
    assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /error|problem/);
  } finally { await mate?.terminate(); await r?.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  const [head] = logOf(log); assert.deepEqual(head.plugins.map((x) => [x.id, x.class]), [['live-test-cosmetic', 'cosmetic']]);
});

test('a whole match through the server', { timeout: 280000 }, async () => {
  const log = tmp('b.log'), { c, ask, close } = await room(log, { matchOptions: { timerScale: 0.01, combatSpeed: 200, clientCombat: false, botRehearsal: 0 } });
  try {
    await ask({ t: 'room.start' }, 60000);
    await c.waitFor('m.public', (p) => p.phase === 'INFO_CHECK', 60000);
    await ask({ t: 'g.infoReady' });
    await ask({ t: 'g.autoplay', on: true });
    const end = await c.waitFor('m.result', () => true, 270000);
    const text = fs.readFileSync(log, 'utf8');
    console.log(text.trim().split('\n').slice(-3).join('\n'), '\n', JSON.stringify(end).slice(0, 300));
    assert.match(text, /R1[45]:/);
    assert.doesNotMatch(text, /error|problem/);
  } finally { await close(); }
  const lines = logOf(log), last = lines.at(-1);
  assert.equal(last.k, 'end'); assert.ok(!last.unfinished); assert.equal(last.log.errors, 0);
  assert.ok(lines.filter((l) => l.k === 'fight').length >= 14);
  assert.ok(!lines.some((l) => l.k === 'step' && l.src === 'human' && l.msg.t !== 'g.infoReady' && l.msg.t !== 'g.autoplay'), 'what autoplay did is not the person\'s');
  console.log(`log: ${lines.length} lines, ${JSON.stringify(last.log)}`);
});
