"""Co-op role training: ppo_attn.py --coop-nets with the role rewards of role_reward.py, unchanged on disk.

  source scripts/cloud_coop_env.sh; python scripts/train_roles.py <run dir> [iters=20] [games=200] [jobs=4]

ROLES       band=role,… : the strategies trained and their roles (default: the first batch of the design)
FIXED_NETS  band=<net export>,… : strategies that play along with a frozen net (default none; e.g.
            band_bonus=models/econ-v0.3.2)
INIT        the starting weights (default models/econ-v0.3.2.pt); also <run>/<band>/state.pt of a co-op run, as the
            start and KL reference; one path for every trained strategy, or band=path,… naming each
FROM        another run dir: a fresh run starts from its nets and optimizers (<FROM>/<band>/state.pt) at its next iteration, with the value
            mapped onto the present scores again; keep it set when the run is resumed. band=run dir,… takes each strategy from its own run; the
            iterations then count on from the latest of them
EARLY       1 (default): each round's points are credited when the round ends (role_reward.rounds); 0: all at the match's end
WARD        the strategy the guard role protects (default band_bonus, the player's)
GAE_LAMBDA  the trainer's λ (default its own 0.95)
DROP_FIXED  1 (default): the steps of the strategies not trained leave the rollout's files before they are loaded, which saves their memory
            and changes nothing else; 0: load them
The ECON_* settings of the design are filled in where they are unset. Resumes from <run>/<band>/state.pt; <run>/stop ends the run after
the iteration. ITERS is the total, not the number to add.
The init's value head predicts the solo reward (about 4 in PPO units; a role score is about 1.6). GAE's λ carries a match's end back only
some 20 steps per iteration of its ~270, so training alone leaves a false drop inside every match (ev −4 … −12 after three iterations):
at the run's first iteration each net's value head is mapped onto its role's returns by one linear fit on that rollout (<run>/calib.json). Besides ppo_attn's files: <run>/role_stats.jsonl (each rollout's / evaluation's
mean terms and role score per strategy), <run>/eval_NNN.json (each evaluated seat's terms), <run>/start/<band> (the nets before
training), <run>/roles.json (a resume with other settings is refused). `R` in the logs is the role score."""
import json, os, shutil, sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
ATTN = os.path.join(ROOT, 'training', 'econ', 'full', 'attn'); PPO = os.path.join(ATTN, 'ppo_attn.py')
sys.path.insert(0, HERE)
import role_reward  # noqa: E402

DEFAULTS = dict(ECON_VWARM=3, ECON_UPD_FRAC=0.25, ECON_CMD_CAND=1, ECON_ROLL_RM=1, ECON_SAVE_EVERY=1, ECON_EVAL_GAMES=100, ECON_EVAL_EVERY=5)

MIN_SLOPE = 0.05


def fit_value(v, ret):
    """(a, c): a · v + c is the least-squares fit of the returns, a at least MIN_SLOPE"""
    v, ret = np.asarray(v, np.float64), np.asarray(ret, np.float64); vv = v.var()
    a = max(MIN_SLOPE, float(((v - v.mean()) * (ret - ret.mean())).mean() / vv) if vv > 0 else 1.0)
    return a, float(ret.mean() - a * v.mean())


def early(rounds, x, mu):
    """per step of one match: round r's points less their mean, x[r] − mu[r], on the last step up to round r, and all of it taken back on
    the last step. The match's total does not change, so the aim stays the role score; only the time of the credit does. Without the
    means the value would have to fall round by round from its flat start"""
    d = np.asarray(x, np.float64) - mu; y = np.zeros(len(rounds))
    np.add.at(y, np.maximum(np.searchsorted(rounds, np.arange(len(d)), 'right') - 1, 0), d); y[-1] -= d.sum()
    return y


def per_band(s, bands):
    """INIT / FROM: a path as it is, band=path,… → {band: path}"""
    if '=' not in s: return s
    out = dict(x.strip().split('=', 1) for x in s.split(',') if x.strip())
    if set(out) != set(bands): sys.exit(f'train_roles: {s!r} names {sorted(out)}, not {sorted(bands)}')
    return out


def set_lr(s):
    """a saved optimizer carries its own learning rate into the run that loads it: ECON_LR, when set, replaces it"""
    lr = os.environ.get('ECON_LR')
    if lr and s.get('opt'):
        for g in s['opt']['param_groups']: g['lr'] = float(lr)


def continue_from(src, run, bands):
    """copy the bands' state.pt of another run (or {band: run}) into a run that has none yet → the first iteration to train"""
    import torch
    many = isinstance(src, dict)
    if many and set(src) != set(bands): sys.exit(f'train_roles: FROM names {sorted(src)}, not {sorted(bands)}')
    ps = {b: os.path.join(src[b] if many else src, b, 'state.pt') for b in bands}
    for p in ps.values():
        if not os.path.exists(p): sys.exit(f'train_roles: {p} is missing')
    its = {torch.load(p, map_location='cpu', weights_only=False)['iter'] for p in ps.values()}; last = max(its)
    if len(its) != 1 and not many: sys.exit(f'train_roles: the nets of {src} are at different iterations: {sorted(its)}')
    for b, p in ps.items():
        q = os.path.join(run, b, 'state.pt')
        if os.path.exists(q): continue
        os.makedirs(os.path.dirname(q), exist_ok=True); s = torch.load(p, map_location='cpu', weights_only=False); s['iter'] = last; set_lr(s); torch.save(s, q)
    return last + 1


STEP = ('tn.u8', 'kc.i32', 'a.i16', 'logp.f32', 'value.f32', 'phi.f32', 'round.i16', 'tmu.i16', 'tmf.f16')   # a rollout's files by what a row is
TOKEN, CAND = ('ti.i16', 'tf.f16', 'tp.f16'), ('cd.f16', 'cp.i16', 'lg.f32', 'cA.u16', 'cB.u16', 'cI.u16', 'cY.u8', 'ct.u8')


def drop_seats(d, bands):
    """rewrite a rollout in place with only the bands' steps; the other seats keep their records, with no step"""
    gp, tp = os.path.join(d, 'games.json'), os.path.join(d, 'tok.json')
    G, tok = json.load(open(gp, encoding='utf-8')), json.load(open(tp)); keep = sorted((g for g in G['games'] if g['n'] and g.get('band') in bands), key=lambda g: g['start'])
    known = {*STEP, *TOKEN, *CAND}; have = [f for f in os.listdir(d) if f.rsplit('.', 1)[-1] in ('f16', 'i16', 'u16', 'u8', 'i32', 'f32')]
    if set(have) - known: sys.exit(f'train_roles: unknown rollout files {sorted(set(have) - known)}; set DROP_FIXED=0')
    off = lambda f, dt: np.concatenate([[0], np.cumsum(np.fromfile(os.path.join(d, f), dt).astype(np.int64))])
    toff, koff = off('tn.u8', np.uint8), off('kc.i32', np.int32); step = [(g['start'], g['start'] + g['n']) for g in keep]
    if (len(toff) - 1, toff[-1], koff[-1]) != (G['N'], tok['T'], G['K']): sys.exit(f'train_roles: the rollout {d} is not as expected; set DROP_FIXED=0')
    for names, spans, rows in ((STEP, step, G['N']), (TOKEN, [(toff[a], toff[b]) for a, b in step], tok['T']), (CAND, [(koff[a], koff[b]) for a, b in step], G['K'])):
        for f in set(names) & set(have):
            p = os.path.join(d, f); size, rest = divmod(os.path.getsize(p), rows)
            if rest: sys.exit(f'train_roles: {p} does not hold {rows} rows; set DROP_FIXED=0')
            with open(p, 'rb') as i, open(p + '.part', 'wb') as o:
                for a, b in spans:
                    i.seek(int(a) * size); left = int(b - a) * size
                    while left: x = i.read(min(left, 1 << 24)); o.write(x); left -= len(x)
            os.replace(p + '.part', p)
    k = {id(g): (koff[a], koff[b]) for g, (a, b) in zip(keep, step)}; n = kn = 0
    for g in G['games']:
        if id(g) not in k: g.update(start=0, n=0, kstart=0, k=0)
    for g in keep: a, b = k[id(g)]; g.update(start=n, kstart=int(kn), k=int(b - a)); n += g['n']; kn += int(b - a)
    G.update(N=n, K=kn); tok.update(N=n, K=kn, T=int(sum(toff[b] - toff[a] for a, b in step)))
    json.dump(G, open(gp, 'w', encoding='utf-8'), ensure_ascii=False); json.dump(tok, open(tp, 'w'))


def scale_head(last, a, c):
    """the value head's last layer: v → a · v + c"""
    import torch
    with torch.no_grad(): last.weight.mul_(a); last.bias.mul_(a).add_(c)


def patch_source(src, bands, fixed):
    """ppo_attn.py's text with the trained bands, the frozen nets beside them and the role log; stops when a line is not as expected"""
    tail = ''.join(f',{b}={p}' for b, p in fixed.items())
    for old, new in (
            ("COOP_BANDS = ['band_bonus', 'band_fund', 'band_amiya', 'band_takecare']", f'COOP_BANDS = {bands!r}'),
            ("""','.join(f"{b}={B[b]['cur']}" for b in COOP_BANDS)}""", """','.join(f"{b}={B[b]['cur']}" for b in COOP_BANDS) + """ + repr(tail) + '}'),
            # how far back a round's points reach: at 0.95 a decision three rounds earlier (some 60 steps) gets 5 % of them, at 0.985 40 %
            ("LAM, CLIP, VF = 0.95, 0.2, 0.5", f"LAM, CLIP, VF = {float(os.environ.get('GAE_LAMBDA', 0.95))}, 0.2, 0.5"),
            # an INIT that is itself a co-op net has the teammate tensors
            ("net = load_init().to(dev); ref = load_init().to(dev)", "net = load_init(team=True).to(dev); ref = load_init(team=True).to(dev)"),
            ("prog(phase='load', t_phase=t1)\n        R = Roll(rdir, GPU_ROLL)\n        if R.N == 0", "prog(phase='load', t_phase=t1); DROP(rdir)\n        R = Roll(rdir, GPU_ROLL)\n        if R.N == 0"),
            # each strategy's own start and KL reference
            ("    bd = os.path.join(runp, b); os.makedirs(bd, exist_ok=True)\n", "    global init\n    init = INITS[b]; bd = os.path.join(runp, b); os.makedirs(bd, exist_ok=True)\n"),
            ("coop_stats(it, 'roll', R.meta['games'])", "coop_stats(it, 'roll', R.meta['games']); CALIBRATE(it, R, B); ROLE_LOG(it, 'roll', R.meta['games'], ROLL_BASE)"),
            ("pt['cR'][ok] * REW\n    return r\n", "pt['cR'][ok] * REW\n    return r + EARLY(R)[idx]\n"),
            ("eg = json.load(open(os.path.join(tmpd('eval'), 'games.json'), encoding='utf-8'))['games']", "eg = WARDED(json.load(open(os.path.join(tmpd('eval'), 'games.json'), encoding='utf-8'))['games'])"),
            ("coop_stats(it, 'eval', eg)", "coop_stats(it, 'eval', eg); ROLE_LOG(it, 'eval', eg, ROLL_BASE)")):
        if src.count(old) != 1: sys.exit(f'train_roles: ppo_attn.py has changed ({src.count(old)} × {old!r}); nothing was run')
        src = src.replace(old, new)
    return src


def main():
    run = os.path.abspath(sys.argv[1]); rest = (sys.argv[2:] + ['20', '200', '4'][len(sys.argv) - 2:])[:3]
    roles = role_reward.parse_roles(os.environ.get('ROLES', 'band_bonus=cast,band_fund=mix,band_amiya=defend,band_takecare=mix'))
    fixed = dict(x.split('=', 1) for x in os.environ.get('FIXED_NETS', '').split(',') if x)
    fixed = {b: os.path.join(ROOT, p) for b, p in fixed.items()}
    init = per_band(os.environ.get('INIT', 'models/econ-v0.3.2.pt'), roles); one = not isinstance(init, dict)
    inits = {b: os.path.join(ROOT, init if one else init[b]) for b in roles}
    if set(roles) & set(fixed): sys.exit(f'train_roles: both trained and fixed: {set(roles) & set(fixed)}')
    for p in [*inits.values(), *fixed.values()]:
        if not os.path.exists(p): sys.exit(f'train_roles: {p} is missing')
    early_on = os.environ.get('EARLY', '1') == '1'; ward = os.environ.get('WARD', 'band_bonus') if 'guard' in roles.values() else None
    if ward and roles.get(ward) == 'guard': sys.exit(f'train_roles: {ward} is the protected strategy; it cannot have the guard role')
    for k, v in DEFAULTS.items(): os.environ.setdefault(k, str(v))
    src_run = os.environ.get('FROM'); first = 0
    os.makedirs(run, exist_ok=True)
    conf = dict(roles=roles, fixed={b: os.path.relpath(p, ROOT) for b, p in fixed.items()}, init=os.path.relpath(os.path.join(ROOT, init), ROOT) if one else init, weights=role_reward.WEIGHTS, early=early_on)
    if ward: conf['ward'] = ward
    if os.environ.get('GAE_LAMBDA'): conf['lambda'] = float(os.environ['GAE_LAMBDA'])
    if src_run: src_run = per_band(src_run, roles); conf['from'] = src_run if isinstance(src_run, dict) else os.path.relpath(os.path.abspath(src_run), ROOT)
    cp = os.path.join(run, 'roles.json')
    if os.path.exists(cp):
        if json.load(open(cp)) != conf: sys.exit(f'train_roles: {cp} was written with other roles, nets or weights; use another run dir')
    if src_run: first = continue_from(src_run, run, roles)
    json.dump(conf, open(cp, 'w'), indent=1)

    def role_log(it, kind, games, base):
        start = os.path.join(run, 'start')
        if kind == 'roll' and it == first and not os.path.isdir(start):   # the exports before the first update
            os.makedirs(start)
            for b in roles:
                for e in ('', '.json'): shutil.copy(os.path.join(base, f'{b}_cur{e}'), os.path.join(start, b + e))
        rows = [dict(seed=g['seed'], band=g['band'], **role_reward.parts(g)) for g in games if not g.get('err')]
        out = dict(it=it, kind=kind)
        for b in [*roles, *fixed]:
            q = [r for r in rows if r['band'] == b]
            if not q: continue
            m = {k: sum(r[k] for r in q) / len(q) for k in role_reward.KEYS}
            out[b] = dict({k: round(v, 4) for k, v in m.items()}, **({'role': roles[b], 'score': round(role_reward.score(roles[b], m), 3)} if b in roles else {}))
        with open(os.path.join(run, 'role_stats.jsonl'), 'a') as f: f.write(json.dumps(out) + '\n')
        if kind == 'eval': json.dump(rows, open(os.path.join(run, f'eval_{it:03d}.json'), 'w'))

    def early_steps(R):
        """per step of the rollout, in PPO units; the rounds' means are those of the run's first rollout (<run>/round_means.json)"""
        if getattr(R, '_early', None) is not None: return R._early
        R._early = np.zeros(R.N)
        if not early_on: return R._early
        gs = [g for g in R.meta['games'] if g['n'] and not g.get('err') and g.get('band') in roles]
        if any(g.get('br') for g in gs): sys.exit('train_roles: per-round points do not support SH_HC_BRANCH')
        x = [role_reward.rounds(roles[g['band']], g) for g in gs]; p = os.path.join(run, 'round_means.json')
        if not os.path.exists(p): json.dump({b: np.mean([y for y, g in zip(x, gs) if g['band'] == b], 0).tolist() for b in {g['band'] for g in gs}}, open(p, 'w'))
        mu = json.load(open(p)); rd = np.asarray(R.round)
        for y, g in zip(x, gs): s = slice(g['start'], g['start'] + g['n']); R._early[s] = full_net.REW * early(rd[s], y, mu[g['band']])
        return R._early

    def calibrate(it, R, B):
        if it != first: return
        R.value = np.array(R.value); out = {}
        for b in roles:
            gs = [g for g in R.meta['games'] if g['n'] and not g.get('err') and g.get('band') == b]
            if not gs: continue
            ix = np.concatenate([np.arange(g['start'], g['start'] + g['n']) for g in gs])
            y = early_steps(R)
            ret = np.concatenate([full_net.REW * full_net.game_R(g) + np.cumsum(y[g['start']:g['start'] + g['n']][::-1])[::-1] for g in gs])
            a, c = fit_value(R.value[ix], ret); R.value[ix] = a * R.value[ix] + c; scale_head(B[b]['net'].vhead[2], a, c); out[b] = [a, c]
        json.dump(out, open(os.path.join(run, 'calib.json'), 'w')); print('value calibrated:', {b: f'×{a:.3f} {c:+.3f}' for b, (a, c) in out.items()}, flush=True)

    warded = lambda games: role_reward.attach_ward(games, ward) if ward else games

    def prepare(d):
        """a rollout before it is loaded: the protected seat's LP into the others' records, the steps not trained dropped"""
        if ward:
            p = os.path.join(d, 'games.json'); G = json.load(open(p, encoding='utf-8')); warded(G['games'])
            json.dump(G, open(p, 'w', encoding='utf-8'), ensure_ascii=False)
        if os.environ.get('DROP_FIXED', '1') == '1': drop_seats(d, roles)

    sys.path[:0] = [ATTN, os.path.join(ROOT, 'training', 'econ', 'full', 'rl')]
    import full_net
    if not full_net.REAL_RW: sys.exit('train_roles: source scripts/cloud_coop_env.sh first')
    full_net.game_R = lambda g: role_reward.score(roles[g['band']], role_reward.parts(g)) if g.get('band') in roles else 0.0
    src = patch_source(open(PPO, encoding='utf-8').read(), list(roles), fixed)
    sys.argv = [PPO, '--mode', 'multi_abyss', '--coop-nets', next(iter(inits.values())), run, *rest]
    print(f'train_roles: {roles}, fixed {list(fixed)}, init {conf.get("from", conf["init"])}; R = role score', flush=True)
    exec(compile(src, PPO, 'exec'), {'__name__': '__main__', '__file__': PPO, 'ROLE_LOG': role_log, 'CALIBRATE': calibrate, 'EARLY': early_steps, 'INITS': inits,
                                               'DROP': prepare, 'WARDED': warded})


if __name__ == '__main__': main()
