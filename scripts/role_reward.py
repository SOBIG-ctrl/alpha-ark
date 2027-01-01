"""Role rewards of the co-op mode (docs/superpowers/specs/2026-12-27-coop-roles-design.md, section 6): one score per seat and match
from its games.json record, and the part of it each round already decides. Roles: defend (聯防型), cast (播報型), mix (綜合型),
guard (保護型: the three that keep one seat, the player's, from losing LP; `attach_ward` gives their records that seat's LP)."""
import sys

ROUNDS = 13          # the normal rounds; 14 = the Final Assault
TEAM_LP = 90.0       # the four starting LP together
LAYERS = 2000.0
BOSS_RATE = 4.0      # own damage that would empty a boss four times within its countdown scores 1
KEYS = ('clean', 'help', 'lp', 'clear', 'fast', 'lay', 'dps', 'hc', 'safe', 'ready', 'hold')   # hc, the seat's share of the Hidden Core damage, is only logged
WEIGHTS = {'defend': dict(clean=10, help=8, lp=4, clear=4), 'cast': dict(clean=2, clear=4, fast=4, lay=20, dps=12)}
WEIGHTS['guard'] = dict(hold=24, clean=4, ready=4, safe=4, clear=4)
# what one more teammate holding its line in round 1 … 13 saves the protected seat, as a share of all of it: 480 matches on the remake's
# dev r130 (the seat loses 5.0 LP when it leaks and no teammate held, 1.8 with one, 0.2 with two; each round by its own losses)
HOLD = (0.015, 0.005, 0.01, 0.04, 0.02, 0.03, 0.11, 0.265, 0.10, 0.075, 0.115, 0.19, 0.025)
WEIGHTS['mix'] = {k: (WEIGHTS['defend'].get(k, 0) + WEIGHTS['cast'].get(k, 0)) / 2 for k in KEYS}


def _record(g):
    """(real, coop, leaked rounds, {round: share of the leak killed} of the 联防 the seat could have joined); None without a record.
    A round counts as leaked when its 聯防 record names the seat a leaker, or when the seat lost LP
    in a round without a record; the rounds a seat did not live to play count as leaked too"""
    r = g.get('real') or {}
    c, lp = r.get('coop'), r.get('lp')
    if not c or not lp: return None
    unite = c.get('unite') or []
    recorded = {e['r'] for e in unite}
    leaked = {e['r'] for e in unite if e['leaker']}
    leaked |= {a[0] for a, b in zip(lp, lp[1:]) if b[1] < a[1] and a[0] not in recorded}
    if r.get('dead'): leaked |= set(range(lp[-1][0], ROUNDS + 1))
    chance = [e for e in unite if any(k != c['seat'] for k in e['leakers'])]
    done = [(e['r'], min(1.0, (e['killed'] or 0) / max(1, e['sent'])) if e['helper'] else 0.0) for e in chance]
    return r, c, {x for x in leaked if x <= ROUNDS}, done


def _layers(row): return min(1.0, (row[5] if len(row) > 5 else 0) / LAYERS)


def attach_ward(games, band):
    """every other seat's record gets `ward` = [[round, LP], …, out?] of the match's seat of `band` (the player's)"""
    of = {g['seed']: g for g in games if g.get('band') == band and not g.get('err')}
    for g in games:
        w = (of.get(g['seed']) or {}).get('real') or {}
        if g.get('band') != band and w.get('lp'): g['ward'] = dict(lp=[x[:2] for x in w['lp']], dead=bool(w.get('dead')))
    return games


def ward_lost(g):
    """{round: the share of the protected seat's first LP it lost in that normal round}, 1 in all at the most"""
    w = g.get('ward')
    if not w: return {}
    rows = [x for x in w['lp'] if x[0] <= ROUNDS + 1]; first = max(1.0, rows[0][1]); out, left = {}, 1.0
    drops = [(a[0], a[1] - b[1]) for a, b in zip(rows, rows[1:])]
    if w['dead'] and rows[-1][0] <= ROUNDS: drops.append((rows[-1][0], rows[-1][1]))
    for r, n in drops:
        if n > 0 and r <= ROUNDS: out[r] = min(left, n / first); left -= out[r]
    return out


def _ready(c, leaked):
    """[(round, 0 … 1)] of the rounds a teammate leaked in: what the seat sent away as a helper, 1 when it held its own line but two others
    were sent (the game picks them), 0 when it leaked itself"""
    return [(e['r'], min(1.0, (e['killed'] or 0) / max(1, e['sent'])) if e['helper'] else float(e['r'] not in leaked))
            for e in c.get('unite') or [] if e['r'] <= ROUNDS and any(k != c['seat'] for k in e['leakers'])]


def _rate(c, k):
    """the seat's own speed on a boss (k fa / hc): its damage in boss pools per full countdown, over BOSS_RATE. Unlike its share of the
    damage it does not rise when the teammates get weaker, and the seats' rates add up to the kill's speed"""
    return min(1.0, float(c.get(k + 'Dmg') or 0) / max(0.05, 1 - (c.get(k + 'Rem') or 0)) / BOSS_RATE)


def parts(g):
    """a seat's terms, each 0 … 1"""
    rec = _record(g)
    if not rec: return dict.fromkeys(KEYS, 0.0)
    r, c, leaked, done = rec
    rd = _ready(c, leaked); clean = 1 - len(leaked) / ROUNDS; row = next((x for x in r['lp'] if x[0] == ROUNDS + 1), r['lp'][-1])
    return dict(clean=clean, help=sum(x for _, x in done) / len(done) if done else clean, lp=min(1.0, max(0.0, c.get('teamLp') or 0) / TEAM_LP),
                clear=float(bool(r.get('hcl'))), fast=((c.get('faRem') or 0) + (c.get('hcRem') or 0)) / 2, lay=_layers(row),
                dps=(_rate(c, 'fa') + _rate(c, 'hc')) / 2, hc=float(c.get('hcDmg') or 0),
                safe=1 - sum(ward_lost(g).values()) if g.get('ward') else 0.0, ready=sum(x for _, x in rd) / len(rd) if rd else clean,
                hold=sum(h for x, h in enumerate(HOLD, 1) if x not in leaked))


def rounds(role, g):
    """[round] → the points round 0 … 14 already decides: clean and help of the round, the layers gained since the round before (noted
    when the prep ends) and, in 14, the Final Assault's kill time and own speed. The team's LP, the clear and the Hidden Core's part stay for
    the match's end"""
    out = [0.0] * (ROUNDS + 2); rec = _record(g); w = WEIGHTS[role]
    if not rec: return out
    r, c, leaked, done = rec; W = lambda k: w.get(k, 0)
    for x in range(1, ROUNDS + 1): out[x] += (x not in leaked) * W('hold') * HOLD[x - 1]
    for x in range(1, ROUNDS + 1): out[x] += (x not in leaked) * (W('clean') + (0 if done else W('help'))) / ROUNDS
    for x, y in done: out[min(x, ROUNDS + 1)] += W('help') * y / len(done)
    if W('ready'):
        rd = _ready(c, leaked)
        for x, y in rd: out[x] += W('ready') * y / len(rd)
        if not rd:
            for x in range(1, ROUNDS + 1): out[x] += W('ready') * (x not in leaked) / ROUNDS
    if W('safe') and g.get('ward'):
        lost = ward_lost(g)
        for x in range(1, ROUNDS + 1): out[x] += W('safe') * (1 / ROUNDS - lost.get(x, 0))
    last = 0.0
    for row in r['lp']:
        if row[0] <= ROUNDS + 1: out[row[0]] += W('lay') * (_layers(row) - last); last = _layers(row)
    out[ROUNDS + 1] += (W('fast') * (c.get('faRem') or 0) + W('dps') * _rate(c, 'fa')) / 2
    return out


def score(role, p): return float(sum(w * p.get(k, 0) for k, w in WEIGHTS[role].items()))


def parse_roles(s):
    """band_amiya=defend,… → {band: role}"""
    out = dict(x.strip().split('=', 1) for x in s.split(',') if x.strip())
    bad = {b: r for b, r in out.items() if r not in WEIGHTS}
    if bad or not out: sys.exit(f'roles: {s!r}: the roles are {", ".join(WEIGHTS)}')
    return out
