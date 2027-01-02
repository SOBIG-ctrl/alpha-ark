// The match log: what every seat had in front of it, what it did, how it stood when each battle began and how that went. One
// JSONL file per match (live/logs/). record(Match, …) → the same class with the log; logs.mjs reads the files back.
//
// Every line: k (its kind), t (ms since the match began), r (round), ph (phase), and what changed since the line before —
//   m: fields of the match, s: { seat: fields of that seat's PlayerState }
// so the state "before" a line is every m / s up to and including that line (logs.mjs puts it together). The fields are the
// game's own, unconverted (pack below); features can be made from them again at any time.
//   head    format, commits, version, difficulty, mode, seed, map, bosses, plugins, seats
//   setup   round 1 begins: each seat's strategy, who plays it, its own operators
//   round   a round begins: all four seats
//   step    an action: seat, src, msg (the game's own message), ok / err. src: human; autoplay (the game plays a person's seat);
//           teammate (our nets); built-in (the game's AI); game (a choice the clock made). auto: the person acted while on autoplay.
//           A person's refused actions are kept; of the others only what worked, without moves from tile to tile.
//   fight   a battle begins: all four seats, the fields (units as sent to the battle, enemies, routes)
//   state   nothing but changes
//   result  how the round went, per seat; end: how the match went
// Nothing here may disturb the match: every hook is guarded, the writing is asynchronous, and a file that cannot be written
// ends the log and nothing else.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const FORMAT = 'alpha-ark-match-log', V = 1;
const LOGS = fileURLToPath(new URL('./logs/', import.meta.url));
const MAX_ERRORS = 20, MAX_WAITING = 64 * 2 ** 20;

// ---- values → JSON. Maps, sets and the numbers JSON has no word for get a tag; functions and links back to the match go
export function pack(v, seat = null, up = []) {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : { $n: String(v) };
  if (typeof v !== 'object') return undefined;
  if (up.includes(v)) return undefined;
  const s = seat?.(v); if (s !== undefined && s !== null) return { $seat: s };
  const deeper = [...up, v], p = (x) => pack(x, seat, deeper);
  if (Array.isArray(v)) return v.map((x) => { const y = p(x); return y === undefined ? null : y; });
  if (v instanceof Map) return { $m: [...v].map(([a, b]) => [p(a), p(b) ?? null]) };
  if (v instanceof Set) return { $s: [...v].map(p) };
  const o = {};
  for (const k of Object.keys(v)) { const y = p(v[k]); if (y !== undefined) o[k] = y; }
  return o;
}
export function unpack(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(unpack);
  if ('$n' in v) return Number(v.$n);
  if ('$m' in v) return new Map(v.$m.map(([a, b]) => [unpack(a), unpack(b)]));
  if ('$s' in v) return new Set(v.$s.map(unpack));
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unpack(x)]));
}

// ---- which fields
/** of a seat: everything it owns but links, its name and looks, and what is marked private (caches), save these */
const SKIP = new Set(['m', 'gd', 'name', 'skins', 'lastEmoteAt']), PRIVATE = new Set(['_diyRecords', '_standInSet', '_tempDue', '_deferItemMerge', '_econLinks', '_econDiyPicks']);
const told = (ps, k) => !SKIP.has(k) && (k[0] !== '_' || PRIVATE.has(k)) && typeof ps[k] !== 'function';
/** a field the seat no longer has */
const GONE = Symbol('gone');
/** replaced, never changed in place: the same object is the same value */
const WHOLE = new Set(['loadout', 'ops', 'standIns', '_standInSet', 'diy', '_diyRecords', 'diyBanned', 'diyBring', 'lastResult']);
/** of the match: on every line, and on the lines that carry all seats */
const NOW = ['teamLp', 'sp', 'draft'];
const EACH_ROUND = ['stageId', 'factions', 'bossId', 'hiddenBossId', 'bondChoice', 'disabledBonds', 'staticInactiveBonds', 'bannedChess', 'setupRevision', 'wave', 'bossWaves',
  'bossPairs', 'pool', 'itemDebt', 'hiddenReached'];
const matchField = (m, k) => (k === 'pool' ? m.pool?.entries : k === 'itemDebt' ? m.itemPool?.debt : m[k]);

/** the commit a folder is on, or its package version, or null */
function commitOf(dir) {
  try { return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim(); } catch { /* no git here */ }
  try { return `v${JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version}`; } catch { return null; }
}

// ---- the file: lines gather here and go out a few times a second, each at its own place in the file, so the piece still on
// its way when the process ends can be written again
class Out {
  constructor(file, say) {
    Object.assign(this, { file, say, lines: [], waiting: 0, at: 0, fd: null, busy: null, timer: null, dead: false });
    this.onExit = () => this.last();
    process.on('exit', this.onExit);
  }
  fail(e) { if (this.dead) return; this.dead = true; this.lines = []; this.say(`problem: the match log stopped (${this.file}): ${e?.message || e}`); process.off('exit', this.onExit); if (this.fd !== null) { fs.close(this.fd, () => {}); this.fd = null; } }
  add(line) {
    if (this.dead) return;
    this.lines.push(line);
    if (!this.timer && !this.busy) { this.timer = setTimeout(() => { this.timer = null; this.pump(); }, 300); this.timer.unref?.(); }
  }
  take() { const s = this.lines.map(text).join(''); this.lines = []; return Buffer.from(s); }
  async pump() {
    if (this.busy || this.dead || !this.lines.length) return;
    try {
      this.busy = this.take();
      if (this.busy.length > MAX_WAITING) throw new Error('the disk does not keep up');
      if (this.fd === null) { await fs.promises.mkdir(path.dirname(this.file), { recursive: true }); this.fd = await new Promise((ok, no) => fs.open(this.file, 'wx', (e, fd) => (e ? no(e) : ok(fd)))); }
      for (let n = 0; n < this.busy.length;) n += await new Promise((ok, no) => fs.write(this.fd, this.busy, n, this.busy.length - n, this.at + n, (e, w) => (e ? no(e) : ok(w))));
      this.at += this.busy.length;
      this.busy = null;
    } catch (e) { this.busy = null; this.fail(e); return; }
    if (this.lines.length) { if (this.closing) await this.pump(); else if (!this.timer) { this.timer = setTimeout(() => { this.timer = null; this.pump(); }, 300); this.timer.unref?.(); } }
  }
  /** the process ends: what is left, at once */
  last() {
    if (this.dead) return;
    try {
      const rest = Buffer.concat([this.busy || Buffer.alloc(0), this.take()]);
      if (!rest.length) return;
      if (this.fd === null) { fs.mkdirSync(path.dirname(this.file), { recursive: true }); this.fd = fs.openSync(this.file, 'w'); }
      fs.writeSync(this.fd, rest, 0, rest.length, this.at);
    } catch { /* gone */ }
  }
  /** the match is over */
  async close() {
    this.closing = true;
    clearTimeout(this.timer); this.timer = null;
    while (!this.dead && (this.busy || this.lines.length)) { if (this.busy) await new Promise((ok) => setTimeout(ok, 20)); else await this.pump(); }
    process.off('exit', this.onExit);
    if (this.fd !== null) { const fd = this.fd; this.fd = null; this.dead = true; await new Promise((ok) => fs.close(fd, ok)); }
  }
}
const text = ({ changes, ...line }) => { const s = JSON.stringify(line); return `${changes ? `${s.slice(0, -1)},${changes}}` : s}\n`; };

// ---- one match
class Log {
  constructor(m, o) {
    this.m = m; this.o = o; this.t0 = Date.now(); this.errors = 0; this.cost = { n: 0, ms: 0, max: 0 };
    this.seatOf = (v) => (v === m ? 'match' : v === m.gd ? 'data' : v.m === m && typeof v.playerId === 'string' ? v.seat : null);
    this.had = { m: new Map(), s: new Map(m.order.map((ps) => [ps.seat, new Map()])) };
    const d = new Date(), two = (x) => String(x).padStart(2, '0');
    this.out = new Out(path.join(o.dir || process.env.LIVE_LOGS || LOGS, `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}-${m.seed.toString(36)}.jsonl`), o.say);
    this.on = true;
  }
  /** of these [field, value] pairs, those that are not what the log last said */
  changed(had, entries) {
    const out = [];
    for (const [k, v] of entries) {
      const was = had.get(k);
      if (was && WHOLE.has(k) && was.v === v) continue;
      const j = v === GONE ? '{"$gone":true}' : JSON.stringify(pack(v, this.seatOf)) ?? 'null';
      if (was?.j === j) { was.v = v; continue; }
      had.set(k, { v, j }); out.push(`${JSON.stringify(k)}:${j}`);
    }
    return out;
  }
  /** what the next line must tell about the match and these seats */
  changes(seats, all) {
    const m = this.m, parts = [];
    const mine = this.changed(this.had.m, (all ? [...NOW, ...EACH_ROUND] : NOW).map((k) => [k, matchField(m, k)]));
    if (mine.length) parts.push(`"m":{${mine.join(',')}}`);
    const s = [];
    for (const ps of seats) {
      const had = this.had.s.get(ps.seat), own = Object.keys(ps).filter((k) => told(ps, k)).map((k) => [k, ps[k]]);
      for (const k of had.keys()) if (!Object.hasOwn(ps, k)) own.push([k, GONE]);
      const c = this.changed(had, own);
      if (c.length) s.push(`"${ps.seat}":{${c.join(',')}}`);
    }
    if (s.length) parts.push(`"s":{${s.join(',')}}`);
    return parts.join(',');
  }
  line(k, body, { seats = [], all = false } = {}) {
    const ln = { k, t: Date.now() - this.t0, r: this.m.round, ph: this.m.phase, ...body, changes: this.changes(seats, all) };
    this.out.add(ln);
    return ln;
  }
  /** runs one of the log's own functions; the match never notices */
  safe(f) {
    if (!this.on) return undefined;
    const t = performance.now();
    try { return f(); } catch (e) {
      if (++this.errors <= 3) this.o.say(`problem: match log: ${e?.stack || e}`);
      if (this.errors >= MAX_ERRORS) { this.on = false; this.out.fail('too many errors'); }
      return undefined;
    } finally { const ms = performance.now() - t; this.cost.n++; this.cost.ms += ms; this.cost.max = Math.max(this.cost.max, ms); }
  }
  player(ps) { return !ps.isBot ? ps.autoplay || ps.left ? 'autoplay' : 'human' : this.o.ours?.(this.m, ps) ? 'teammate' : 'built-in'; }

  head() {
    const m = this.m, { o } = this;
    this.line('head', {
      format: FORMAT, v: V, at: new Date(this.t0).toISOString(), commits: o.commits, version: m.data.config?.version?.id ?? null, mode: m.mode, modeId: m.modeId, difficulty: m.difficulty, seed: m.seed,
      stageId: m.stageId, bossId: m.bossId, hiddenBossId: m.hiddenBossId, cs: m.cs, rules: pack(m.rules ?? null), plugins: m.opts.livePlugins ?? null, clientCombat: m.clientCombat,
      seats: m.order.map((ps) => ({ seat: ps.seat, playerId: ps.playerId, by: this.player(ps) })),
    }, { seats: m.order, all: true });
  }
  setup() {
    this.line('setup', { seats: this.m.order.map((ps) => ({ seat: ps.seat, by: this.player(ps), band: ps.bandId, diy: (ps.diyBring || []).map((id) => ({ slot: id, ...ps.diy?.[id] })) })) });
  }
  /** how the teammates are doing, as a person sees them */
  mates(ps) { return this.m.order.filter((x) => x !== ps).map((x) => ({ seat: x.seat, lp: x.lp, funds: x.funds, lvl: x.shop?.level, up: x.deployCount, cap: x.deployCap, ready: !!x.ready, alive: x.alive !== false })); }
  /** an action about to happen → its line; done() says how it went */
  step(ps, src, msg, { auto = false, mates = false } = {}) {
    return this.line('step', { seat: ps.seat, src, ...(auto ? { auto: true } : {}), msg: pack(msg), ...(mates ? { mates: this.mates(ps) } : {}) }, { seats: DRAFT.has(msg?.t) ? this.m.order : [ps] });
  }
  done(ln, res) { if (ln) { const bad = res === false || (res && (res.error || res.ok === false)); ln.ok = !bad; if (bad) ln.err = String(res?.detail || res?.error || 'refused').slice(0, 120); } }

  /** a refused action of an AI seat is no line; what changed before it stays told */
  drop(ln) { if (ln.changes) { ln.k = 'state'; for (const k of ['seat', 'src', 'msg', 'ok', 'err']) delete ln[k]; } else this.out.lines = this.out.lines.filter((x) => x !== ln); }
  /** while `f` runs, what this seat's action sets off by itself is not an action */
  as(ps, f) { const was = this.acting; this.acting = ps; try { return f(); } finally { this.acting = was; } }

  fight(kind) { return this.line('fight', { kind, fields: [] }, { seats: this.m.order, all: true }); }
  field(ln, o) {
    if (ln.fields.some((f) => f.fieldId === o.fieldId)) return;
    const same = ln.fields.findIndex((f) => f.routes && f.waveId === o.waveId);
    ln.fields.push({
      fieldId: o.fieldId, kind: o.kind, waveId: o.waveId ?? null, bossId: o.bossId ?? null, stageId: o.stageId, rect: pack(o.rect), timeLimit: pack(o.timeLimit), seed: o.seed, flags: pack(o.flags),
      players: (o.players || []).map((p) => ({ seat: p.seat, side: p.side, colOffset: p.colOffset, units: pack(p.units, this.seatOf), bonds: pack(p.bonds, this.seatOf) })),
      spawns: pack(o.spawns, this.seatOf), overrides: pack(o.enemyOverrides ?? null), ...(same < 0 ? { routes: pack(o.routes) } : { routesOf: ln.fields[same].fieldId }),
    });
  }
  result(kind, more = {}) {
    const m = this.m, sum = (o) => Object.values(o || {}).reduce((a, x) => a + (Number(x) || 0), 0);
    this.line('result', { kind, ...more, seats: m.order.map((ps) => {
      const x = m.lastResults?.get(ps.playerId), leaked = (x?.leaked || []).filter((l) => l && l.counted !== false).length;
      return { seat: ps.seat, lp: ps.lp, alive: ps.alive !== false, ...(x ? { killed: x.killed ?? 0, total: x.total ?? 0, leaked, perfect: !!x.perfect, damage: Math.round(x.damageDealt || 0), coins: x.coins ?? 0, layers: sum(x.layerGains), tempLayers: sum(x.tempLayerGains) } : {}) };
    }) });
  }
  async end(body) {
    if (!this.on) return;
    this.safe(() => this.line('end', { ...body, log: { calls: this.cost.n, ms: +this.cost.ms.toFixed(1), slowest: +this.cost.max.toFixed(2), errors: this.errors } }, { seats: this.m.order }));
    this.on = false;
    await this.out.close();
  }
}

/** choices made with the others' in view: their seats are told too */
const DRAFT = new Set(['g.band', 'g.diyBring']);
/** messages that are not play */
const QUIET = new Set(['g.watch', 'g.peek', 'g.emote', 'g.unitStats', 'g.bandFocus']);
/** the seat's own methods → the message a person would have sent (the AI seats and autoplay call them directly) */
const AS_MSG = {
  buy: (slot) => ({ t: 'g.buy', slot }), refresh: () => ({ t: 'g.refresh' }), freeze: () => ({ t: 'g.freeze' }), levelUp: () => ({ t: 'g.levelUp' }), sell: (uid) => ({ t: 'g.sell', uid }),
  move: (uid, to, dir) => ({ t: 'g.move', uid, to, dir }), equip: (itemUid, targetUid, replaceUid) => ({ t: 'g.equip', itemUid, targetUid, ...(replaceUid != null ? { replaceUid } : {}) }),
  useArt: (itemUid, row, col, dir) => ({ t: 'g.art', itemUid, row, col, dir }), destroy: (uid) => ({ t: 'g.destroy', uid }), unequip: (itemUid) => ({ t: 'g.unequip', itemUid }),
  pickReward: (idx) => ({ t: 'g.reward', idx }), useCommand: (effectId, target) => ({ t: 'g.command', effectId, target }), pickCommand: (choiceId, idx) => ({ t: 'g.commandChoice', choiceId, idx }),
  setReady: (ready) => ({ t: 'g.ready', ready: !!ready }),
};
/** of the AI seats: a move within the board, or of a summon — steps of laying out, the battle's line has the result */
const layingOut = (ps, name, a) => { if (name !== 'move') return false; const at = ps.find(a[0]); return !at || at.piece.kind === 'token' || (at.area === 'board' && a[1]?.area === 'board'); };

/**
 * @param {any} Base the Match class
 * @param {{ say?: (s: string) => void, dir?: string, repos?: { dev: string, ark: string }, ours?: (m, ps) => boolean, always?: boolean }} o
 *   say: the text log; dir: where the files go (LIVE_LOGS, else live/logs); ours: this AI seat plays with our nets; always: also
 *   matches without a person (LIVE_LOG_AI=1)
 */
export function record(Base, { say = () => {}, dir = null, repos = null, ours = null, always = process.env.LIVE_LOG_AI === '1' } = {}) {
  if (process.env.LIVE_LOGS === 'off') return Base;
  const o = { say, dir, ours, commits: { dev: repos ? commitOf(repos.dev) : null, alphaArk: repos ? commitOf(repos.ark) : null } };
  return class extends Base {
    /** @type {Log | null} */ matchLog = null;
    /** the log's line for a choice made outside the seat's own methods (band, own operators, card) */
    _logged(ps, msg, f) {
      const L = this.matchLog;
      if (!L?.on || !ps || L.acting === ps) return f();
      const src = L.player(ps) === 'human' ? 'game' : L.player(ps), ln = L.safe(() => L.step(ps, src, msg));
      const res = L.as(ps, f); L.safe(() => L.done(ln, res)); return res;
    }
    start() {
      if (!this.matchLog && (always || this.order.some((ps) => !ps.isBot))) {
        try { this.matchLog = new Log(this, o); this._watchSeats(); } catch (e) { this.matchLog = null; say(`problem: match log: ${e?.stack || e}`); }
        this.matchLog?.safe(() => this.matchLog.head());
      }
      return super.start();
    }
    /** AI seats and autoplay: their calls of the seat's methods, outermost only */
    _watchSeats() {
      const L = this.matchLog;
      for (const ps of this.order) for (const [name, toMsg] of Object.entries(AS_MSG)) {
        const was = ps[name]; if (typeof was !== 'function') continue;
        Object.defineProperty(ps, name, { configurable: true, enumerable: false, writable: true, value: function (...a) {
          if (this !== ps || !L.on || L.acting === ps || L.player(ps) === 'human') return was.apply(this, a);
          const skip = L.safe(() => layingOut(ps, name, a)) ?? true;
          const ln = skip ? null : L.safe(() => L.step(ps, L.player(ps), toMsg(...a)));
          const res = L.as(ps, () => was.apply(this, a));
          L.safe(() => { L.done(ln, res); if (ln && !ln.ok) L.drop(ln); });
          return res;
        } });
      }
    }
    _handleSeatIntent(ps, msg) {
      const L = this.matchLog, t = msg?.t;
      if (!L?.on || ps?.spectator || typeof t !== 'string' || QUIET.has(t) || t.startsWith('b.')) return super._handleSeatIntent(ps, msg);
      const src = ps.isBot ? L.player(ps) : 'human', ln = L.safe(() => L.step(ps, src, msg, { auto: !ps.isBot && ps.autoplay, mates: true }));
      const res = L.as(ps, () => super._handleSeatIntent(ps, msg));
      L.safe(() => L.done(ln, res));
      return res;
    }
    setLoadout(playerId, loadout, ops) {
      const L = this.matchLog, ps = this.players.get(playerId), ln = ps && !ps.isBot ? L?.safe(() => L.step(ps, 'human', { t: 'room.loadout', loadout, ops })) : null;
      const res = super.setLoadout(playerId, loadout, ops); L?.safe(() => L.done(ln, res)); return res;
    }
    acceptAiHandover(botId, name) { const res = super.acceptAiHandover(botId, name); const L = this.matchLog; if (res?.ok) L?.safe(() => L.line('handover', { seat: this.players.get(botId)?.seat })); return res; }
    _applyBand(ps, bandId, x) { return this._logged(ps, { t: 'g.band', bandId }, () => super._applyBand(ps, bandId, x)); }
    _applyDiyBring(ps, slots) { return this._logged(ps, { t: 'g.diyBring', slots: [...(slots || [])] }, () => super._applyDiyBring(ps, slots)); }
    _applyCard(ps, idx) { return this._logged(ps, { t: 'g.choice', idx }, () => super._applyCard(ps, idx)); }
    pickPersonalChoice(ps, idx, choiceId) { return this._logged(ps, { t: 'g.choice', idx, choiceId }, () => super.pickPersonalChoice(ps, idx, choiceId)); }

    _startRoundAfterOffers(r) {
      const x = super._startRoundAfterOffers(r), L = this.matchLog;
      L?.safe(() => { if (!L.named) { L.named = true; L.setup(); } L.line('round', {}, { seats: this.order, all: true }); });
      return x;
    }
    /** a battle: its line, and every field that starts while `f` runs */
    _fight(kind, f) {
      const L = this.matchLog, ln = L?.safe(() => L.fight(kind)) ?? null, was = L?.open;
      if (L) { L.open = ln; L.bossEnd = null; }
      try { return f(); } finally { if (L) L.open = was ?? null; }
    }
    startCombat() { return this._fight('normal', () => super.startCombat()); }
    startUnite(plan) { return this._fight('unite', () => super.startUnite(plan)); }
    startFinalAssault(hidden) { return this._fight(hidden ? 'hidden' : 'boss', () => super.startFinalAssault(hidden)); }
    _ccField(f) { const L = this.matchLog; if (L?.open) L.safe(() => L.field(L.open, { ...f.opts, fieldId: f.fieldId, kind: f.kind })); return super._ccField(f); }
    newBattle(opts) { const L = this.matchLog; if (L?.open) L.safe(() => L.field(L.open, opts)); return super.newBattle(opts); }

    settle(plan, uniteResult) {
      const x = super.settle(plan, uniteResult), L = this.matchLog;
      L?.safe(() => { const u = this.uniteResultView, seat = (id) => this.players.get(id)?.seat;
        L.result('normal', u ? { unite: { through: u.through, helpers: u.helpers.map(seat), leakers: u.leakers.map(seat), losses: Object.fromEntries(Object.entries(u.losses).map(([id, n]) => [seat(id), n])) } } : {}); });
      return x;
    }
    /** seconds of the boss's countdown gone: the server's own battle clock, or the browsers' */
    _bossSeconds() { return (this.runner ? this.runner.time : Math.max(0, ...this.fields.map((f) => this._fieldElapsed(f)))) / this.gd.combatTimeScale; }
    /** the browsers' battles: the boss is down (or the team is) now; their results come later */
    _endFinal(reason) { const L = this.matchLog; if (!this._finalEnding) L?.safe(() => { L.bossEnd = this._bossSeconds(); }); return super._endFinal(reason); }
    _finishFinal(hidden, resultOf) {
      const L = this.matchLog, now = this.phase, pool = this.bossPool, clock = L?.safe(() => L.bossEnd ?? this._bossSeconds()), x = super._finishFinal(hidden, resultOf);
      if (now === (hidden ? 'HIDDEN_CORE' : 'FINAL_ASSAULT')) L?.safe(() => {
        L.result(hidden ? 'hidden' : 'boss', { hp: Math.max(0, pool.hp), maxHp: pool.maxHp, clock: +clock.toFixed(1), teamLp: this.teamLp, share: this.order.map((ps) => +((pool.byPlayer.get(ps.playerId) || 0) / pool.maxHp).toFixed(4)) });
      });
      return x;
    }
    finish(a) {
      const over = this.ended, x = super.finish(a), L = this.matchLog;
      if (!over && this.ended) L?.end({ ...this.outcome, rounds: this.lastResultMsg?.roundsPassed ?? null }).catch(() => {});
      return x;
    }
    dispose() { const L = this.matchLog; if (L?.on && !this.disposed) L.end({ unfinished: true }).catch(() => {}); return super.dispose(); }
  };
}
