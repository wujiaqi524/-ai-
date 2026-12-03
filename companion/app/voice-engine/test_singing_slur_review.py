import unittest
import numpy as np
from singing_slur_review import boundary_rms


class SlurReviewTests(unittest.TestCase):
    def test_local_gap_is_reported_without_inventing_a_quality_score(self):
        samples=np.full(24000,.1,dtype='float32')
        self.assertEqual(boundary_rms(samples,24000,.5)['longestNearSilentRunSeconds'],0)
        samples[round(.48*24000):round(.52*24000)]=0
        measured=boundary_rms(samples,24000,.5)
        self.assertAlmostEqual(measured['longestNearSilentRunSeconds'],.04)
        self.assertNotIn('naturalness',measured)
        with self.assertRaises(ValueError):
            boundary_rms(samples,24000,4)


if __name__=='__main__':
    unittest.main()
