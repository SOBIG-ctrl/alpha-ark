"""How well three AI teammates protect the player's seat: paired comparison of two eval_roles.py runs on the same seeds.

  python scripts/ward_report.py <base out dir> <new out dir> [band_bonus]      dirs may be comma-separated lists of parts

Per match, of the protected seat: LP lost in rounds 1–13, whether it fell to 10 LP or less, whether it was out, the share of rounds with two or
more teammates holding their own line; the Hidden Core's clear; both leaders' kill seconds (matches that killed them in both runs)."""
import json, math, os, statistics as st, sys


def load(dirs, ward):
    by = {}
    for d in dirs.split(','):
        for g in json.load(open(os.path.join(d, 'games.json'), encoding='utf-8'))['games']: by.setdefault(g['seed'], {})[g.get('band')] = g
    out = {}
    for s, gs in by.items():
        b = gs.get(ward)
        if not b or any(g.get('err') for g in gs.values()): continue
        r, c = b['real'], b['real']['coop']; rows = [x for x in r['lp'] if x[0] <= 14]; dead = bool(r.get('dead')) and rows[-1][0] < 14
        low = 0 if dead else min(x[1] for x in rows); un = {e['r']: e for e in c['unite']}
        two = sum(len([k for k in un[i]['leakers'] if k != c['seat']]) <= 1 if i in un else 1 for i in range(1, 14)) / 13
        out[s] = {'LP lost': rows[0][1] - low, '10 LP or less': float(low <= 10), 'out': float(dead), '2+ teammates clean': two, 'clear': float(bool(r.get('hcl'))),
                  'Final Assault s': c.get('faSec'), 'Hidden Core s': c.get('hcSec'), **{f'{k} clean': clean(g) for k, g in gs.items()}}
    return out


def clean(g):
    c = g['real']['coop']; n = {e['r'] for e in c['unite'] if e['leaker']}; return 1 - len([r for r in n if r <= 13]) / 13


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
