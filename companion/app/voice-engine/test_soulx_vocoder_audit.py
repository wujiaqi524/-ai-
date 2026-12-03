import unittest
import numpy as np
from soulx_vocoder_audit import pair_gain


class PairGainTests(unittest.TestCase):
    def test_one_shared_gain_preserves_relative_level(self):
        original=np.array([-.4,.5,.2]);decoded=original*3
        gain=pair_gain(original,decoded)
        self.assertAlmostEqual(gain,.95/1.5)
        np.testing.assert_allclose(decoded*gain,original*gain*3)

    def test_no_gain_when_both_peaks_are_below_limit(self):
        self.assertEqual(pair_gain(np.array([.1,.2]),np.array([.3,.4])),1.)

    def test_silent_nonfinite_or_stereo_pair_rejected(self):
        for bad in [np.zeros(3),np.array([float('nan')]),np.zeros((3,2))]:
            with self.assertRaises(ValueError):pair_gain(np.array([.1,.2]),bad)


if __name__=='__main__':unittest.main()
