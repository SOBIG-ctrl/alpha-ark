"""python scripts/test_role_reward.py"""
import os, sys, unittest, unittest.mock
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import role_reward as R
import train_roles as T


def seat(unite=(), lp=None, team=45, hcl=True, hc=0.25, dead=False, seat=0):
    lp = lp if lp is not None else [[r, 25, 1, 5, 8, 100 * r] for r in range(1, 16)]
    return {'band': 'band_amiya', 'real': {'hcl': hcl, 'dead': dead, 'lp': lp, 'coop': {'seat': seat, 'unite': list(unite), 'teamLp': team, 'hcDmg': hc}}}


def un(r, helper=False, leaker=False, leakers=(1,), sent=10, killed=None):
    return {'r': r, 'helpers': [], 'leakers': list(leakers), 'sent': sent, 'through': 0, 'helper': helper, 'leaker': leaker, 'killed': killed}


class Parts(unittest.TestCase):
    def test_plain(self):
        p = R.parts(seat([un(3, helper=True, killed=5), un(4)]))
        self.assertEqual((p['clean'], p['help'], p['lp'], p['clear'], p['hc'], p['lay']), (1, 0.25, 0.5, 1, 0.25, 0.7))

    def test_leaks(self):
        lp = [[r, 25 if r <= 6 else 23, 1, 5, 8, 0] for r in range(1, 16)]   # LP lost in round 6, which has no 联防 record
        self.assertAlmostEqual(R.parts(seat([un(2, leaker=True, leakers=(0,))], lp))['clean'], 1 - 2 / 13)

    def test_a_recorded_leak_that_costs_lp_counts_once(self):
        lp = [[r, 25 if r <= 6 else 23, 1, 5, 8, 0] for r in range(1, 16)]
        self.assertAlmostEqual(R.parts(seat([un(6, leaker=True, leakers=(0,))], lp))['clean'], 1 - 1 / 13)

    def test_out_early(self):   # out in round 5: rounds 5–13 are not held
        lp = [[r, 25, 1, 5, 8, 10 * r] for r in range(1, 6)]
        p = R.parts(seat([], lp, team=0, hcl=False, hc=0, dead=True))
        self.assertAlmostEqual(p['clean'], 4 / 13); self.assertEqual((p['clear'], p['lay']), (0, 50 / 2000))

    def test_no_teammate_leak(self):   # help = clean, also when only the seat itself leaked
        p = R.parts(seat([un(2, leaker=True, leakers=(0,))])); self.assertEqual(p['help'], p['clean'])

    def test_caps(self):
        lp = [[r, 25, 1, 5, 8, 9000] for r in range(1, 16)]
        p = R.parts(seat([un(3, helper=True, killed=99)], lp, team=200)); self.assertEqual((p['help'], p['lp'], p['lay']), (1, 1, 1))

    def test_boss_speed(self):   # the countdown left at the two kills; no kill = 0
        g = seat(); c = g['real']['coop']; c.update(faRem=0.8, hcRem=0.6); self.assertAlmostEqual(R.parts(g)['fast'], 0.7)
        c['hcRem'] = None; self.assertAlmostEqual(R.parts(g)['fast'], 0.4)
        self.assertNotIn('hc', R.WEIGHTS['cast'])                      # the damage share is only logged

    def test_own_boss_speed(self):   # the seat's damage in boss pools per full countdown, over 4; the two bosses' mean
        g = seat(); c = g['real']['coop']; c.update(faDmg=0.5, faRem=0.75, hcDmg=0.4, hcRem=0.5); self.assertAlmostEqual(R.parts(g)['dps'], (2.0 + 0.8) / 2 / 4)
        c.update(hcRem=None); self.assertAlmostEqual(R.parts(g)['dps'], (2.0 + 0.4) / 2 / 4)      # not killed: the whole countdown
        c.update(faDmg=1.0, faRem=0.99, hcDmg=1.0, hcRem=0.99); self.assertEqual(R.parts(g)['dps'], 1)

    def test_a_weaker_team_does_not_raise_it(self):   # the same own damage per second, half the team's: the share doubles, dps stays
        a, b = seat(), seat(); a['real']['coop'].update(faDmg=0.25, faRem=0.75, hcDmg=0); b['real']['coop'].update(faDmg=0.5, faRem=0.5, hcDmg=0)
        self.assertAlmostEqual(R.parts(a)['dps'], R.parts(b)['dps'])

    def test_no_record(self): self.assertEqual(set(R.parts({'real': None}).values()), {0.0})


class LearningRate(unittest.TestCase):
    def test_the_set_rate_replaces_the_saved_one(self):
        s = {'opt': {'param_groups': [{'lr': 3e-5}]}}
        with unittest.mock.patch.dict(os.environ, {'ECON_LR': '8e-5'}): T.set_lr(s)
        self.assertEqual(s['opt']['param_groups'][0]['lr'], 8e-5)
        with unittest.mock.patch.dict(os.environ): os.environ.pop('ECON_LR', None); T.set_lr(s)
        self.assertEqual(s['opt']['param_groups'][0]['lr'], 8e-5)


class Guard(unittest.TestCase):   # the player's seat (band_bonus) loses 2 LP in round 3 and 7 in round 8
    def games(self, ward_lp, dead=False, **k):
        a = dict(seat(seat=1, **k), seed=7, band='band_amedic'); b = dict(seat(lp=ward_lp, dead=dead), seed=7, band='band_bonus')
        return R.attach_ward([a, b], 'band_bonus')

    def test_the_protected_seats_lp(self):
        lp = [[r, 18 if r <= 3 else 16 if r <= 8 else 9] for r in range(1, 15)]; a, b = self.games(lp)
        self.assertAlmostEqual(R.parts(a)['safe'], 0.5); self.assertNotIn('ward', b); self.assertEqual(R.ward_lost(a), {3: 2 / 18, 8: 7 / 18})

    def test_the_protected_seat_out(self):
        a, _ = self.games([[r, 18 if r <= 3 else 6] for r in range(1, 6)], dead=True); self.assertAlmostEqual(R.parts(a)['safe'], 0)

    def test_hold_counts_the_rounds_by_what_they_cost(self):
        self.assertAlmostEqual(sum(R.HOLD), 1); self.assertEqual(len(R.HOLD), R.ROUNDS)
        a, _ = self.games(None, unite=[un(8, leaker=True, leakers=(1,)), un(2, leaker=True, leakers=(1,))]); self.assertAlmostEqual(R.parts(a)['hold'], 1 - 0.265 - 0.005)

    def test_ready(self):   # round 2 helped and killed half; round 4 clean, not picked; round 5 leaked itself; round 6 only its own leak
        u = [un(2, helper=True, leakers=(0,), killed=5), un(4, leakers=(0,)), un(5, leaker=True, leakers=(0, 1)), un(6, leaker=True, leakers=(1,))]
        a, _ = self.games(None, unite=u); self.assertAlmostEqual(R.parts(a)['ready'], 1.5 / 3)

    def test_the_rounds_add_up(self):
        lp = [[r, 18 if r <= 3 else 16 if r <= 8 else 9] for r in range(1, 15)]; w = R.WEIGHTS['guard']
        for u in ([], [un(2, helper=True, leakers=(0,), killed=5), un(5, leaker=True, leakers=(0, 1))]):
            a, _ = self.games(lp, unite=u); p = R.parts(a); x = R.rounds('guard', a)
            self.assertAlmostEqual(sum(x), sum(w[k] * p[k] for k in ('safe', 'clean', 'ready', 'hold')))
            self.assertAlmostEqual(x[8], w['safe'] * (1 / 13 - 7 / 18) + w['clean'] / 13 + w['hold'] * R.HOLD[7] + (0 if u else w['ready'] / 13))


class Score(unittest.TestCase):
    def test_weights(self):
        one = dict.fromkeys(R.KEYS, 1.0)
        self.assertEqual([R.score(r, one) for r in ('defend', 'cast', 'mix')], [26, 42, 34])
        for k in R.KEYS: self.assertEqual(R.WEIGHTS['mix'].get(k, 0), (R.WEIGHTS['defend'].get(k, 0) + R.WEIGHTS['cast'].get(k, 0)) / 2)

    def test_the_cast_role_is_about_layers(self):
        self.assertEqual((R.WEIGHTS['cast']['lay'], R.WEIGHTS['cast']['dps'], R.WEIGHTS['cast']['fast']), (20, 12, 4))
        self.assertEqual(max(R.WEIGHTS['cast'], key=R.WEIGHTS['cast'].get), 'lay')

    def test_roles(self):
        self.assertEqual(R.parse_roles('band_amiya=defend,band_fund=cast'), {'band_amiya': 'defend', 'band_fund': 'cast'})
        with self.assertRaises(SystemExit): R.parse_roles('band_amiya=tank')


class Patch(unittest.TestCase):
    def test_real_source(self):
        with open(T.PPO, encoding='utf-8') as f: src = f.read()
        s = T.patch_source(src, ['band_amiya'], {'band_bonus': '/x/net'})
        self.assertIn("COOP_BANDS = ['band_amiya']", s); self.assertIn('band_bonus=/x/net', s); self.assertIn('return r + EARLY(R)[idx]', s); self.assertIn('eg = WARDED(', s); compile(s, T.PPO, 'exec')

    def test_lambda(self):
        src = open(T.PPO, encoding='utf-8').read()
        self.assertIn('LAM, CLIP, VF = 0.95, 0.2, 0.5', T.patch_source(src, ['band_amiya'], {}))
        with unittest.mock.patch.dict(os.environ, {'GAE_LAMBDA': '0.985'}): self.assertIn('LAM, CLIP, VF = 0.985, 0.2, 0.5', T.patch_source(src, ['band_amiya'], {}))

    def test_changed_source_is_refused(self):
        with self.assertRaises(SystemExit): T.patch_source('COOP_BANDS = []', ['band_amiya'], {})


class Calibrate(unittest.TestCase):
    def test_value_head_follows_the_returns(self):
        import numpy as np, torch
        head = torch.nn.Sequential(torch.nn.Linear(3, 4), torch.nn.GELU(), torch.nn.Linear(4, 1)); x = torch.randn(500, 3)
        v = head(x)[:, 0].detach().numpy(); a, c = T.fit_value(v, 0.2 * v + 0.9)
        T.scale_head(head[2], a, c)
        np.testing.assert_allclose(head(x)[:, 0].detach().numpy(), 0.2 * v + 0.9, atol=1e-4)

    def test_a_value_against_the_returns_keeps_a_small_slope(self):
        import numpy as np
        v = np.linspace(3, 5, 100); a, c = T.fit_value(v, 6 - v)
        self.assertEqual(a, T.MIN_SLOPE); self.assertAlmostEqual(float(np.mean(a * v + c)), 2.0)


class Rounds(unittest.TestCase):
    def test_each_round_gets_its_part(self):
        x = R.rounds('mix', seat([un(2, leaker=True, leakers=(0,)), un(3, helper=True, killed=5), un(4)])); w = R.WEIGHTS['mix']
        lay = w['lay'] * 100 / 2000                                   # seat(): 100 layers more every round
        self.assertEqual(len(x), 15)
        self.assertAlmostEqual(x[1], w['clean'] / 13 + lay); self.assertAlmostEqual(x[2], lay)
        self.assertAlmostEqual(x[3], w['clean'] / 13 + lay + w['help'] * 0.5 / 2); self.assertAlmostEqual(x[14], lay)

    def test_the_rounds_add_up_to_the_terms(self):
        dead = [[r, 25, 1, 5, 8, 10 * r] for r in range(1, 6)]; high = [[r, 25, 1, 5, 8, 300 * r] for r in range(1, 16)]
        for g in (seat(), seat([un(2, leaker=True, leakers=(0,))]), seat([un(3, helper=True, killed=5), un(4), un(14, helper=True, killed=3)]),
                  seat([], dead, team=0, hcl=False, hc=0, dead=True), seat([], high)):
            p = R.parts(g)
            for role, w in R.WEIGHTS.items():
                self.assertAlmostEqual(sum(R.rounds(role, g)), sum(w.get(k, 0) * p[k] for k in ('clean', 'help', 'ready', 'hold', 'lay')))
        self.assertEqual(sum(R.rounds('mix', {'real': None})), 0)

    def test_the_final_assault_kill_is_paid_in_round_14(self):
        g = seat(); a = R.rounds('cast', g); g['real']['coop'].update(faRem=0.8, hcRem=0.6); b = R.rounds('cast', g)
        w = R.WEIGHTS['cast']['fast']
        self.assertAlmostEqual(b[14] - a[14], w * 0.8 / 2); self.assertAlmostEqual(sum(b) - sum(a), w * 0.8 / 2)

    def test_the_own_final_assault_speed_is_paid_in_round_14(self):
        g = seat(hc=0.4); a = R.rounds('cast', g); g['real']['coop'].update(faDmg=0.5); b = R.rounds('cast', g)   # not killed: 0.5 pools per countdown
        self.assertAlmostEqual(b[14] - a[14], R.WEIGHTS['cast']['dps'] * 0.5 / 4 / 2); self.assertAlmostEqual(sum(b) - sum(a), b[14] - a[14])

    def test_steps(self):   # a round's part (less its mean) falls on the round's last step, and the match's total stays
        import numpy as np
        x, mu = np.zeros(15), np.zeros(15); x[1], x[2], x[4], mu[2] = 3, 5, 7, 1
        y = T.early([0, 1, 1, 2, 2, 5], x, mu)
        np.testing.assert_allclose(y, [0, 0, 3, 0, 4 + 7, -14])       # round 4 without a step: the last step before it

    def test_a_seat_out_early(self):
        import numpy as np
        mu = np.ones(15); mu[0] = 0; y = T.early([1, 1, 2], np.zeros(15), mu); np.testing.assert_allclose(y, [0, -1, 1])


class Drop(unittest.TestCase):
    def test_only_the_trained_seats_steps_stay(self):
        import json, tempfile, numpy as np
        with tempfile.TemporaryDirectory() as d:
            w = lambda f, x: np.asarray(x).tofile(os.path.join(d, f)); r = lambda f, t: np.fromfile(os.path.join(d, f), t).tolist()
            # seats q (2 steps), p (1), q (1), p (2); tokens and candidates per step as below; every row holds its own number
            tn, kc = np.array([1, 2, 3, 1, 2, 1], np.uint8), np.array([2, 1, 2, 3, 1, 2], np.int32)
            w('tn.u8', tn); w('kc.i32', kc); w('value.f32', np.arange(6, dtype=np.float32)); w('ti.i16', np.repeat(np.arange(10, dtype=np.int16), 2)); w('cp.i16', np.arange(11, dtype=np.int16))
            games = [dict(band=b, start=s, n=n, kstart=k, k=m) for b, s, n, k, m in (('q', 0, 2, 0, 3), ('p', 2, 1, 3, 2), ('q', 3, 1, 5, 3), ('p', 4, 2, 8, 3))]
            json.dump(dict(games=games, N=6, K=11, DYN=1), open(os.path.join(d, 'games.json'), 'w')); json.dump(dict(T=10, N=6, K=11), open(os.path.join(d, 'tok.json'), 'w'))
            T.drop_seats(d, {'p': 'cast'})
            self.assertEqual((r('value.f32', np.float32), r('tn.u8', np.uint8), r('kc.i32', np.int32)), ([2, 4, 5], [3, 2, 1], [2, 1, 2]))
            self.assertEqual((r('ti.i16', np.int16), r('cp.i16', np.int16)), ([3, 3, 4, 4, 5, 5, 7, 7, 8, 8, 9, 9], [3, 4, 8, 9, 10]))
            G, t = (json.loads(open(os.path.join(d, x)).read()) for x in ('games.json', 'tok.json'))
            self.assertEqual([(g['start'], g['n'], g['kstart'], g['k']) for g in G['games']], [(0, 0, 0, 0), (0, 1, 0, 2), (0, 0, 0, 0), (1, 2, 2, 3)])
            self.assertEqual((G['N'], G['K'], t['T'], t['N'], t['K']), (3, 5, 6, 3, 5))
            w('new.f32', np.zeros(3, np.float32))
            with self.assertRaises(SystemExit): T.drop_seats(d, {'p': 'cast'})


class Continue(unittest.TestCase):
    def setUp(self):
        import tempfile, torch
        self.t = tempfile.TemporaryDirectory(); self.a, self.b = os.path.join(self.t.name, 'a'), os.path.join(self.t.name, 'b')
        for x, it in (('p', 19), ('q', 19)): os.makedirs(os.path.join(self.a, x)); torch.save({'iter': it}, os.path.join(self.a, x, 'state.pt'))

    def tearDown(self): self.t.cleanup()

    def test_copies_once(self):
        import torch
        self.assertEqual(T.continue_from(self.a, self.b, ['p', 'q']), 20); p = os.path.join(self.b, 'p', 'state.pt')
        torch.save({'iter': 23}, p); self.assertEqual(T.continue_from(self.a, self.b, ['p', 'q']), 20)
        self.assertEqual(torch.load(p)['iter'], 23)                    # the run's own progress stays

    def test_refuses(self):
        import torch
        with self.assertRaises(SystemExit): T.continue_from(self.a, self.b, ['p', 'none'])
        torch.save({'iter': 5}, os.path.join(self.a, 'q', 'state.pt'))
        with self.assertRaises(SystemExit): T.continue_from(self.a, self.b, ['p', 'q'])
        self.assertFalse(os.path.exists(self.b))

    def test_several_runs_go_on_from_the_latest_iteration(self):
        import torch
        c = os.path.join(self.t.name, 'c'); os.makedirs(os.path.join(c, 'q')); torch.save({'iter': 39, 'net': 1}, os.path.join(c, 'q', 'state.pt'))
        self.assertEqual(T.continue_from({'p': self.a, 'q': c}, self.b, ['p', 'q']), 40)
        s = [torch.load(os.path.join(self.b, x, 'state.pt')) for x in 'pq']; self.assertEqual([x['iter'] for x in s], [39, 39]); self.assertEqual(s[1]['net'], 1)
        with self.assertRaises(SystemExit): T.continue_from({'p': self.a}, self.b, ['p', 'q'])

    def test_per_band(self):
        self.assertEqual(T.per_band('models/x.pt', ['p', 'q']), 'models/x.pt')
        self.assertEqual(T.per_band('p=a/s.pt,q=b/s.pt', ['p', 'q']), {'p': 'a/s.pt', 'q': 'b/s.pt'})
        with self.assertRaises(SystemExit): T.per_band('p=a/s.pt', ['p', 'q'])


if __name__ == '__main__': unittest.main()
