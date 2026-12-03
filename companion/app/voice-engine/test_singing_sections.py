import unittest

import numpy as np

from singing_sections import suggest_sections


class SectionTests(unittest.TestCase):
    def test_repeated_melody_is_recommended_and_never_marked_verified(self):
        rng = np.random.default_rng(2)
        frames = rng.random((12, 120))
        motif = np.eye(12)[:, [0, 2, 4, 7, 5, 4, 2, 0, 7, 9, 7, 5, 4, 2, 0, 4]]
        frames[:, 32:48] = motif
        frames[:, 80:96] = motif
        result = suggest_sections(frames, np.ones(120), seconds=8)
        self.assertTrue(result)
        self.assertIn(result[0]['startSeconds'], [16., 40.])
        self.assertEqual(result[0]['repetitionSimilarity'], 1.)
        self.assertTrue(all(not item['chorusVerified'] for item in result))

    def test_silence_loud_drone_and_short_clip_do_not_become_choruses(self):
        for frames, energy in [(np.ones((12, 120)), np.zeros(120)),
                               (np.ones((12, 120)), np.ones(120)),
                               (np.eye(12)[:, :10], np.ones(10))]:
            self.assertEqual(suggest_sections(frames, energy, seconds=8), [])

    def test_loud_unrelated_section_does_not_outweigh_repetition(self):
        rng = np.random.default_rng(5)
        frames = rng.random((12, 120))
        motif = np.eye(12)[:, [0, 4, 7, 2] * 4]
        frames[:, 24:40] = motif; frames[:, 80:96] = motif
        energy = np.ones(120); energy[45:65] = 3
        result = suggest_sections(frames, energy, seconds=8)
        self.assertTrue(result)
        self.assertIn(result[0]['startSeconds'], [12., 40.])
        self.assertTrue(all(not 22.5 <= row['startSeconds'] < 32.5 for row in result))

    def test_invalid_features_and_times_fail(self):
        with self.assertRaises(ValueError):
            suggest_sections(np.zeros((12, 20)), np.zeros(21))
        with self.assertRaises(ValueError):
            suggest_sections(np.full((12, 20), np.nan), np.zeros(20))
        with self.assertRaises(ValueError):
            suggest_sections(np.zeros((12, 20)), np.zeros(20), seconds=float('nan'))


if __name__ == '__main__':
    unittest.main()
