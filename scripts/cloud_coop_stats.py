"""Team results of sh_env co-op runs (games.json), with 95 % intervals: python scripts/cloud_coop_stats.py <out dir> [<out dir> …]
The same metrics as ppo_attn.py's coop_stats: per match, Final Assault won, Hidden Core reached / cleared, 联防 fields, LP saved; per
strategy, the mean own Hidden Core damage as a share of the pool (the training reward is 30 × the share). Rates: Wilson intervals;
means: ± 1.96 standard errors."""
import json, math, os, sys
import statistics as st

BANDS = [('band_bonus', '复奏'), ('band_fund', '小贾斯汀'), ('band_amiya', '阿米娅'), ('band_takecare', '华法琳')]


def wilson(k, n, z=1.96):
    p = k / n; d = 1 + z * z / n; c = (p + z * z / (2 * n)) / d; h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return f'{100 * p:.1f}% ({k}/{n}) [{100 * (c - h):.1f}, {100 * (c + h):.1f}]'


def mean(x, f='.4f'):
    e = 1.96 * st.stdev(x) / math.sqrt(len(x)) if len(x) > 1 else 0
    return f'{st.fmean(x):{f}} ± {e:{f}}'


for d in sys.argv[1:]:
    G = json.load(open(os.path.join(d, 'games.json'), encoding='utf-8'))['games']
    ok = [g for g in G if not g.get('err') and (g.get('real') or {}).get('coop')]
    M = {}
    for g in ok: M.setdefault(g['seed'], []).append(g)
    M = list(M.values()); n = len(M); co = lambda g: g['real']['coop']
    print(f'== {d}: {n} matches, {len(ok)} seats, {len(G) - len(ok)} records left out (errors), seeds {min(m[0]["seed"] for m in M)}–{max(m[0]["seed"] for m in M)}')
    for name, k in (('Final Assault won', 'win'), ('Hidden Core reached', 'hid'), ('Hidden Core cleared', 'hcl')):
        print(f'  {name:20} {wilson(sum(bool(m[0]["real"].get(k)) for m in M), n)}')
    print(f'  联防 per match        {mean([co(m[0]).get("uniteN", len(co(m[0]).get("unite", []))) for m in M], ".2f")}')
    print(f'  LP saved per match   {mean([sum(co(g).get("lpSaved", 0) for g in m) for m in M], ".2f")}')
    print(f'  team HC damage share {mean([sum(co(g).get("hcDmg", 0) for g in m) for m in M])}')
    for b, z in BANDS:
        gs = [g for g in ok if g.get('band') == b]
        if gs: print(f'  {b:14} seats {len(gs):4}  hcDmg {mean([co(g).get("hcDmg", 0.0) for g in gs])}  hcHp {st.fmean(co(g).get("hcHp", 0) for g in gs) / 1e6:.2f}M')
