"""Role rewards of the co-op mode (docs/superpowers/specs/2026-12-27-coop-roles-design.md, section 6): one score per seat and match
from its games.json record, and the part of it each round already decides. Roles: defend (聯防型), cast (播報型), mix (綜合型)."""
import sys

ROUNDS = 13          # the normal rounds; 14 = the Final Assault
TEAM_LP = 90.0       # the four starting LP together
LAYERS = 2000.0
BOSS_RATE = 4.0      # own damage that would empty a boss four times within its countdown scores 1
KEYS = ('clean', 'help', 'lp', 'clear', 'fast', 'lay', 'dps', 'hc')   # hc, the seat's share of the Hidden Core damage, is only logged
WEIGHTS = {'defend': dict(clean=10, help=8, lp=4, clear=4), 'cast': dict(clean=2, clear=4, fast=4, lay=20, dps=12)}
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


def _rate(c, k):
    """the seat's own speed on a boss (k fa / hc): its damage in boss pools per full countdown, over BOSS_RATE. Unlike its share of the
    damage it does not rise when the teammates get weaker, and the seats' rates add up to the kill's speed"""
    return min(1.0, float(c.get(k + 'Dmg') or 0) / max(0.05, 1 - (c.get(k + 'Rem') or 0)) / BOSS_RATE)


def parts(g):
    """a seat's terms, each 0 … 1"""
    rec = _record(g)
    if not rec: return dict.fromkeys(KEYS, 0.0)
    r, c, leaked, done = rec
    clean = 1 - len(leaked) / ROUNDS; row = next((x for x in r['lp'] if x[0] == ROUNDS + 1), r['lp'][-1])
    return dict(clean=clean, help=sum(x for _, x in done) / len(done) if done else clean, lp=min(1.0, max(0.0, c.get('teamLp') or 0) / TEAM_LP),
                clear=float(bool(r.get('hcl'))), fast=((c.get('faRem') or 0) + (c.get('hcRem') or 0)) / 2, lay=_layers(row),
                dps=(_rate(c, 'fa') + _rate(c, 'hc')) / 2, hc=float(c.get('hcDmg') or 0))


def rounds(role, g):
    """[round] → the points round 0 … 14 already decides: clean and help of the round, the layers gained since the round before (noted
    when the prep ends) and, in 14, the Final Assault's kill time and own speed. The team's LP, the clear and the Hidden Core's part stay for
    the match's end"""
    out = [0.0] * (ROUNDS + 2); rec = _record(g); w = WEIGHTS[role]
    if not rec: return out
    r, c, leaked, done = rec; W = lambda k: w.get(k, 0)
    for x in range(1, ROUNDS + 1): out[x] += (x not in leaked) * (W('clean') + (0 if done else W('help'))) / ROUNDS
    for x, y in done: out[min(x, ROUNDS + 1)] += W('help') * y / len(done)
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
