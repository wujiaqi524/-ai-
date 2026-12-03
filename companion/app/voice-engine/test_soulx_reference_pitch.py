import unittest
import numpy as np
from soulx_reference_pitch import syllable_pitch


class PitchTests(unittest.TestCase):
    def test_median_ignores_unvoiced_invalid_and_out_of_range_frames(self):
        values=np.array([0,220,220,np.nan,220,880,0,220,220,0.])
        pitch,stats=syllable_pitch(values,0,.1,60)
        self.assertEqual(pitch,57)
        self.assertFalse(stats['fallback'])

    def test_insufficient_voicing_keeps_old_label(self):
        pitch,stats=syllable_pitch(np.array([0.,0.,220]),0,.03,60)
        self.assertEqual(pitch,60)
        self.assertTrue(stats['fallback'])
        with self.assertRaises(ValueError):
            syllable_pitch(np.zeros(10),-1,.1,60)


if __name__=='__main__':
    unittest.main()
