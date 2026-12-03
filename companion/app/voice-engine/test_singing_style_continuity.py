import unittest

import numpy as np

from singing_style_continuity_audit import attenuation_segments, frame_energy
from singing_style_edit_check import ensure_reprocessing_allowed


class ContinuityTests(unittest.TestCase):
    def test_fixed_gain_is_not_a_gap(self):
        energy = np.ones(100)
        self.assertEqual(attenuation_segments(energy, energy * .2)['attenuationSegments'], [])

    def test_new_short_gap_is_detected(self):
        energy = np.ones(100)
        candidate = energy.copy()
        candidate[25:29] = .01
        segment = attenuation_segments(energy, candidate)['attenuationSegments'][0]
        self.assertEqual((segment['startSeconds'], segment['endSeconds']), (.25, .29))

    def test_stereo_cancellation_is_visible(self):
        signal = np.tile([1., -1.], 240)
        mono, stereo = frame_energy(np.stack([signal, -signal], axis=1), 24000)
        self.assertTrue(np.all(mono == 0))
        self.assertTrue(np.all(stereo == 1))

    def test_listener_feedback_blocks_reprocessing(self):
        for state in [{'auditoryReview': 'user-reported-stuttering'}, {'routePaused': True},
                      {'auditoryReview': 'accepted'}]:
            with self.subTest(state=state), self.assertRaises(ValueError):
                ensure_reprocessing_allowed(state)

    def test_pending_candidate_can_be_checked(self):
        ensure_reprocessing_allowed({'auditoryReview': 'pending'})


if __name__ == '__main__':
    unittest.main()
