"""How well three AI teammates protect the player's seat: paired comparison of two eval_roles.py runs on the same seeds.

  python scripts/ward_report.py <base out dir> <new out dir> [band_bonus]      dirs may be comma-separated lists of parts

Per match, of the protected seat: LP lost in rounds 1–13, whether it fell to 10 LP or less, whether it was out, the share of rounds with two or
more teammates holding their own line, rounds in which all four leaked (nobody can help); each seat's share of rounds held, and the same weighted
by what the rounds cost (role_reward.HOLD); the Hidden Core's clear; both leaders' kill seconds (matches that killed them in both runs)."""
import json, math, os, statistics as st, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import role_reward  # noqa: E402


def load(dirs, ward):
    by = {}
    for d in dirs.split(','):
        for g in json.load(open(os.path.join(d, 'games.json'), encoding='utf-8'))['games']: by.setdefault(g['seed'], {})[g.get('band')] = g
    out = {}
    for s, gs in by.items():
        b = gs.get(ward)
        if not b or any(g.get('err') for g in gs.values()): continue
        r, c = b['real'], b['real']['coop']; rows = [x for x in r['lp'] if x[0] <= 14]; dead = bool(r.get('dead')) and rows[-1][0] < 14
        low = 0 if dead else min(x[1] for x in rows); lk = {k: role_reward._record(g)[2] for k, g in gs.items()}
        held = [sum(i not in x for k, x in lk.items() if k != ward) for i in range(1, 14)]   # a round all four leaked in has no 聯防 record
        out[s] = {'LP lost': rows[0][1] - low, '10 LP or less': float(low <= 10), 'out': float(dead), '2+ teammates held': sum(n >= 2 for n in held) / 13, 'rounds nobody held': float(sum(n == 0 and i in lk[ward] for i, n in enumerate(held, 1))), 'clear': float(bool(r.get('hcl'))),
                  'Final Assault s': c.get('faSec'), 'Hidden Core s': c.get('hcSec'), **{f'{k} clean': 1 - len(x) / 13 for k, x in lk.items()},
                  **{f'{k} hold': role_reward.parts(g)['hold'] for k, g in gs.items()}}
    return out


def main(a, b, ward='band_bonus'):
    A, B = load(a, ward), load(b, ward); seeds = sorted(A.keys() & B.keys()); print(f'{len(seeds)} matches in both ({len(A)} / {len(B)})')
    for k in A[seeds[0]]:
        p = [(A[s][k], B[s].get(k)) for s in seeds]; p = [x for x in p if None not in x]
        if len(p) < 2: continue
        d = [y - x for x, y in p]; e = 1.96 * st.stdev(d) / math.sqrt(len(d))
        print(f'  {k:22} {st.fmean(x for x, _ in p):8.3f} → {st.fmean(y for _, y in p):8.3f}   {st.fmean(d):+.3f} ± {e:.3f}{"  *" if abs(st.fmean(d)) > e else ""}')


if __name__ == '__main__':
    if len(sys.argv) < 3: sys.exit(__doc__)
    main(*sys.argv[1:4])
