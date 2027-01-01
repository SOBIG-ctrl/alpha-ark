"""Greedy co-op matches with chosen nets, and paired comparisons of two such runs.

  source scripts/cloud_coop_env.sh
  python scripts/eval_roles.py run <out dir> <games> <seed0> [band=<net export> …]     strategies not named play models/econ-v0.3.2
  python scripts/eval_roles.py compare <base> <new> [band …]     <out dir> or a train_roles eval_NNN.json; same seeds; new − base

compare prints, per strategy, the terms and the role scores, with 95 % intervals over the matches."""
import json, math, os, statistics as st, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import role_reward  # noqa: E402

BASE = os.path.join(ROOT, 'models', 'econ-v0.3.2')


def rows_of(G):
    role_reward.attach_ward(G, os.environ.get('WARD', 'band_bonus'))   # the guard role's terms: the protected strategy's LP
    return [dict(seed=g['seed'], band=g['band'], **role_reward.parts(g)) for g in G if not g.get('err')]


def run(out, games, seed0, *nets):
    nets = dict(x.split('=', 1) for x in nets); out = os.path.abspath(out); os.makedirs(out, exist_ok=True)
    env = dict(os.environ, SH_LITE='1', ECON_CMD_CAND='1')
    if nets: env['ECON_COOP_NETS'] = ','.join(f'{b}={os.path.abspath(p)}' for b, p in nets.items())
    subprocess.run([os.environ['ECON_SH_ENV'], out, 'policy', games, seed0, BASE, '1', os.environ.get('JOBS', '4')], env=env, check=True,
                   stdout=open(os.path.join(out, 'stdout'), 'w'), stderr=open(os.path.join(out, 'stderr'), 'w'))
    G = json.load(open(os.path.join(out, 'games.json'), encoding='utf-8'))['games']
    json.dump(rows_of(G), open(os.path.join(out, 'parts.json'), 'w'))
    print(f'{out}: {len(G)} seats, {sum(bool(g.get("err")) for g in G)} errors')


def load(p):
    if os.path.exists(os.path.join(p, 'games.json')): rows = rows_of(json.load(open(os.path.join(p, 'games.json'), encoding='utf-8'))['games'])
    else: rows = json.load(open(os.path.join(p, 'parts.json') if os.path.isdir(p) else p))
    if any(k not in r for r in rows for k in role_reward.KEYS): sys.exit(f'compare: {p} was written with other terms')
    for r in rows: r.update({f'R_{k}': role_reward.score(k, r) for k in role_reward.WEIGHTS})
    return {(r['seed'], r['band']): r for r in rows}


def compare(a, b, *bands):
    A, B = load(a), load(b); keys = sorted(A.keys() & B.keys())
    if not keys: sys.exit('compare: no seed and strategy in common')
    if len(keys) < max(len(A), len(B)): print(f'only {len(keys)} of {len(A)} / {len(B)} seats are in both')
    for band in bands or sorted({k[1] for k in keys}):
        ks = [k for k in keys if k[1] == band]; print(f'{band}  n {len(ks)}')
        for m in [*role_reward.KEYS, *(f'R_{r}' for r in role_reward.WEIGHTS)]:
            d = [B[k][m] - A[k][m] for k in ks]; e = 1.96 * st.stdev(d) / math.sqrt(len(d)) if len(d) > 1 else float('nan')
            print(f'  {m:9} {st.fmean(A[k][m] for k in ks):8.4f} → {st.fmean(B[k][m] for k in ks):8.4f}   {st.fmean(d):+.4f} ± {e:.4f}{"  *" if abs(st.fmean(d)) > e else ""}')


if __name__ == '__main__':
    if len(sys.argv) < 4 or sys.argv[1] not in ('run', 'compare'): sys.exit(__doc__)
    {'run': run, 'compare': compare}[sys.argv[1]](*sys.argv[2:])
