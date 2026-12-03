import unittest
import numpy as np
from singing_dynamics import shape_phrases


class DynamicsTests(unittest.TestCase):
    def test_envelope_preserves_zero_crossings_duration_and_energy(self):
        rate = 24000
        samples = (.2*np.sin(2*np.pi*220*np.arange(rate*2)/rate)).astype('float32')
        score = {'phoneme': '<SP> zh_a1 <SP> zh_a1 <SP>', 'duration': '.1 .8 .2 .8 .1'}
        output, stats = shape_phrases(samples, rate, score)
        self.assertEqual(output.shape, samples.shape)
        self.assertTrue(np.array_equal(np.signbit(output), np.signbit(samples)))
        self.assertAlmostEqual(stats['sourceRms'], stats['outputRms'], places=6)
        self.assertLess(np.max(np.abs(output)), .95)
        self.assertGreater(np.max(np.abs(output-samples)), .001)
        for invalid in [samples*0, samples+np.nan, samples[:-rate]]:
            with self.assertRaises(ValueError):
                shape_phrases(invalid, rate, score)


if __name__ == '__main__':
    unittest.main()
