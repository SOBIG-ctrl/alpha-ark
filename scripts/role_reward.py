"""Role rewards of the co-op mode (docs/superpowers/specs/2026-12-27-coop-roles-design.md, section 6): one score per seat at the
match's end, from its games.json record. Roles: defend (聯防型), cast (播報型), mix (綜合型)."""
import sys

ROUNDS = 13          # the normal rounds; 14 = the Final Assault
TEAM_LP = 90.0       # the four starting LP together
LAYERS = 2000.0
KEYS = ('clean', 'help', 'lp', 'clear', 'hc', 'lay')
WEIGHTS = {'defend': dict(clean=10, help=8, lp=4, clear=4), 'cast': dict(clean=2, clear=4, hc=16, lay=16)}
WEIGHTS['mix'] = {k: (WEIGHTS['defend'].get(k, 0) + WEIGHTS['cast'].get(k, 0)) / 2 for k in KEYS}


def parts(g):
    """a seat's six terms, each 0 … 1. A round counts as leaked when its 聯防 record names the seat a leaker, or when the seat lost LP
    in a round without a record; the rounds a seat did not live to play count as leaked too"""
    r = g.get('real') or {}
    c, lp = r.get('coop'), r.get('lp')
    if not c or not lp: return dict.fromkeys(KEYS, 0.0)
    unite = c.get('unite') or []
    recorded = {e['r'] for e in unite}
    leaked = {e['r'] for e in unite if e['leaker']}
    leaked |= {a[0] for a, b in zip(lp, lp[1:]) if b[1] < a[1] and a[0] not in recorded}
    if r.get('dead'): leaked |= set(range(lp[-1][0], ROUNDS + 1))
    clean = 1 - len({x for x in leaked if x <= ROUNDS}) / ROUNDS
    # 聯防 the seat could have joined: some teammate leaked
    chance = [e for e in unite if any(k != c['seat'] for k in e['leakers'])]
    done = [min(1.0, (e['killed'] or 0) / max(1, e['sent'])) if e['helper'] else 0.0 for e in chance]
    row = next((x for x in lp if x[0] == ROUNDS + 1), lp[-1])
    return dict(clean=clean, help=sum(done) / len(done) if done else clean, lp=min(1.0, max(0.0, c.get('teamLp') or 0) / TEAM_LP),
                clear=float(bool(r.get('hcl'))), hc=float(c.get('hcDmg') or 0), lay=min(1.0, (row[5] if len(row) > 5 else 0) / LAYERS))


def score(role, p): return float(sum(w * p[k] for k, w in WEIGHTS[role].items()))


def parse_roles(s):
    """band_amiya=defend,… → {band: role}"""
    out = dict(x.strip().split('=', 1) for x in s.split(',') if x.strip())
    bad = {b: r for b, r in out.items() if r not in WEIGHTS}
    if bad or not out: sys.exit(f'roles: {s!r}: the roles are {", ".join(WEIGHTS)}')
    return out
