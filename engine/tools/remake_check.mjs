// The match layer of sh_env's co-op battles (SH_DUMP_BATTLES) against the remake's own: for every dumped game a co-op Match of the
// checkout with the same seed draws its stage, factions, leaders and each round's wave, and every dumped spec's seed, stage, wave, spawns
// (times, keys, counts, routes, the enemies' multipliers), routes, flags, leader and pool must be those.
//   SP_REPO=<checkout> node tools/remake_check.mjs <dump.jsonl> --version act3autochess@V3_1_2
import fs from 'node:fs';
import { isDeepStrictEqual as same } from 'node:util';
import { pathToFileURL } from 'node:url';
const R = (p) => pathToFileURL(`${process.env.SP_REPO}/${p}`).href;
await import(R('tools/versions/runtime.mjs'));
const { Match } = await import(R('server/match/Match.js')), { VirtualScheduler } = await import(R('server/match/scheduler.js')), { getData } = await import(R('server/data.js'));
const { buildNormalWave, buildBossWave, withBounties, bossFieldSpawns } = await import(R('server/match/waves.js')), { deriveSeed, createRng } = await import(R('server/sim/rng.js'));
const { pairPlayers, bossPoolHp, bossPairSalt } = await import(R('server/match/finalAssault.js'));
const data = getData({ log: { warn() {}, error() {}, info() {} } }), log = { info() {}, debug() {}, warn() {}, error() {} };
const seats = [0, 1, 2, 3].map((i) => ({ seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true }));
const games = new Map();
for (const l of fs.readFileSync(process.argv[2], 'utf8').split('\n')) if (l) { const x = JSON.parse(l); if (!games.has(x.game)) games.set(x.game, []); games.get(x.game).push(x); }
const count = {}, bad = [];
const plain = (v) => JSON.parse(JSON.stringify(v ?? null));
const check = (x, what, a, b) => { const k = `${x.spec.kind} ${what}`; count[k] ??= [0, 0]; count[k][0]++; if (!same(plain(a), plain(b))) { count[k][1]++; if (bad.length < 6) bad.push(`${x.game} r${x.r} ${x.fieldId} ${what}\n    engine ${JSON.stringify(a)?.slice(0, 400)}\n    remake ${JSON.stringify(b)?.slice(0, 400)}`); } };
// a seat's bounties as the remake holds them, read back from the spec; the remake then places them in the wave itself
const bountiesOf = (s, pid) => { const by = new Map(); for (const x of s.spawns) if (x.tag === 'bounty' && x.ownerPlayerId === pid) { const id = x.mods?.bountyId, k = `${id}|${x.enemyKey}`; if (!by.has(k)) by.set(k, { id, card: { enemyKey: x.enemyKey, count: 0, coin: x.bounty?.coins ?? 0, payout: x.bounty ? 'kill' : 'perfect' } }); by.get(k).card.count += x.count; } return [...by.values()]; };
const spawnsOf = (list) => list.map(({ ownerPlayerId, ...s }) => JSON.stringify(Object.fromEntries(Object.entries(s).sort(([a], [b]) => (a < b ? -1 : 1))))).sort();
for (const [seed, xs] of games) {
  const m = new Match({ roomCode: 'EF', mode: 'coop', difficulty: 'ABYSS', modeId: 'mode_multi_abyss', seats, seed, data, log, scheduler: new VirtualScheduler(), botRehearsal: 0, send: () => true, broadcast: () => {}, onEnd: () => {} });
  for (let r = 1; r <= 15; r++) {
    const here = xs.filter((x) => x.r === r), boss = here.filter((x) => x.spec.kind === 'boss' || x.spec.kind === 'hidden');
    const wave = r < 14 ? buildNormalWave(m.gd, m.rngWaves, m.factions, r) : null;
    for (const x of here) {
      const s = x.spec; check(x, 'stage', s.stageId, m.stageId);
      if (s.kind === 'normal') {
        check(x, 'seed', x.seed, deriveSeed(m.seed, `n:${r}:${x.fieldId === 'n:ai_0' ? 0 : x.fieldId.slice(2)}`));
        check(x, 'wave', s.waveId, wave.templateId); check(x, 'timeLimit', s.timeLimit, wave.timeLimit);
        check(x, 'spawns', spawnsOf(s.spawns), spawnsOf(m._sanitizeSpawns(withBounties(m.gd, r, wave, bountiesOf(s, 'ai_0'), 'ai_0'))));
        check(x, 'routes', s.routes, wave.routes); check(x, 'flags', s.flags, { layerGainsEnabled: true, ...m.gd.dp });
      }
    }
    if (boss.length) {
      const bossId = r === 14 ? m.bossId : m.hiddenBossId;
      for (const x of boss) {
        check(x, 'leader', x.spec.bossId, bossId); check(x, 'pool', x.spec.boss.poolMax, bossPoolHp(m.gd, bossId, m.order.length));
        check(x, 'seed', x.seed, deriveSeed(m.seed, `${x.fieldId}:${r}`)); check(x, 'enemyScale', x.spec.flags.enemyScale, m.gd.enemyScale(r));
      }
      if (r === 14 || boss.length === 2) boss.forEach((x) => { const w = buildBossWave(m.gd, m.rngWaves, m.factions, r, { bossId, solo: x.spec.players.length === 1 }); check(x, 'wave', x.spec.waveId, w.templateId); check(x, 'routes', x.spec.routes, w.routes);
        const ps = x.spec.players.map((p) => ({ playerId: p.playerId, bounties: bountiesOf(x.spec, p.playerId) }));
        check(x, 'spawns', spawnsOf(x.spec.spawns), spawnsOf(m._sanitizeSpawns(bossFieldSpawns(m.gd, r, w, ps)))); });
    }
  }
  m.dispose?.();
}
console.log(`${games.size} games`); for (const [k, [n, d]] of Object.entries(count)) console.log(`  ${k}: ${n} compared, ${d} different`);
for (const b of bad) console.log(b);
process.exit(bad.length ? 1 : 0);
