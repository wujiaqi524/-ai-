import unittest

import numpy as np

from singing_mix import combine


class MixingTests(unittest.TestCase):
    def test_mono_vocal_preserves_stereo_backing_and_prevents_clipping(self):
        voice = np.full((100, 1), .8)
        backing = np.column_stack([np.full(100, .4), np.full(100, .2)])
        output, stats = combine(voice, backing, max_offset_samples=0)
        self.assertEqual(output.shape, (100, 2))
        self.assertLessEqual(float(np.max(np.abs(output))), .950001)
        self.assertTrue(np.all(output[:, 0] > output[:, 1]))
        self.assertAlmostEqual(stats['gain'], .95 / 1.2)

    def test_small_length_difference_pads_end_without_changing_sample_timing(self):
        voice = np.zeros((10, 1)); voice[2] = .5
        backing = np.zeros((12, 2)); backing[8] = .1
        output, _ = combine(voice, backing, max_offset_samples=2)
        np.testing.assert_allclose(output[2], [.5, .5])
        np.testing.assert_allclose(output[8], [.1, .1])
        with self.assertRaisesRegex(ValueError, 'lengths differ'):
            combine(voice, backing, max_offset_samples=1)

    def test_silence_and_invalid_samples_fail_before_export(self):
        for vocals in [np.zeros((10, 1)), np.full((10, 1), np.nan), np.zeros((10, 3))]:
            with self.assertRaises(ValueError):
                combine(vocals, np.zeros((10, 2)), max_offset_samples=0)


if __name__ == '__main__':
    unittest.main()
