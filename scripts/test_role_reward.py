"""python scripts/test_role_reward.py"""
import os, sys, unittest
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

    def test_no_record(self): self.assertEqual(set(R.parts({'real': None}).values()), {0.0})


class Score(unittest.TestCase):
    def test_weights(self):
        one = dict.fromkeys(R.KEYS, 1.0)
        self.assertEqual([R.score(r, one) for r in ('defend', 'cast', 'mix')], [26, 38, 32])
        for k in R.KEYS: self.assertEqual(R.WEIGHTS['mix'].get(k, 0), (R.WEIGHTS['defend'].get(k, 0) + R.WEIGHTS['cast'].get(k, 0)) / 2)

    def test_roles(self):
        self.assertEqual(R.parse_roles('band_amiya=defend,band_fund=cast'), {'band_amiya': 'defend', 'band_fund': 'cast'})
        with self.assertRaises(SystemExit): R.parse_roles('band_amiya=tank')


class Patch(unittest.TestCase):
    def test_real_source(self):
        with open(T.PPO, encoding='utf-8') as f: src = f.read()
        s = T.patch_source(src, ['band_amiya'], {'band_bonus': '/x/net'})
        self.assertIn("COOP_BANDS = ['band_amiya']", s); self.assertIn('band_bonus=/x/net', s); compile(s, T.PPO, 'exec')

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


if __name__ == '__main__': unittest.main()
