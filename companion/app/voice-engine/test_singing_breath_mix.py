import unittest
import numpy as np
from singing_breath_mix import mix_into_rests


class BreathMixTests(unittest.TestCase):
    def test_changes_only_rest_and_preserves_sung_pcm(self):
        baseline=np.full(1000,20,dtype='int16')
        output,intervals=mix_into_rests(baseline,100,[{'samples':np.full(30,100),'startSeconds':2.1,'gain':1}],[(2,2.5)])
        self.assertEqual(intervals,[(210,240)])
        self.assertTrue(np.array_equal(output[:210],baseline[:210]))
        self.assertTrue(np.array_equal(output[240:],baseline[240:]))
        self.assertGreater(output[225],baseline[225])

    def test_sung_syllable_cannot_be_overlaid(self):
        with self.assertRaises(ValueError):
            mix_into_rests(np.zeros(1000,dtype='int16'),100,[{'samples':np.ones(30),'startSeconds':2.4,'gain':1}],[(2,2.5)])

    def test_overlapping_breaths_rejected(self):
        event={'samples':np.ones(30),'startSeconds':2.1,'gain':1}
        with self.assertRaises(ValueError):
            mix_into_rests(np.zeros(1000,dtype='int16'),100,[event,event],[(2,3)])

    def test_clipping_does_not_trigger_global_gain_change(self):
        with self.assertRaises(ValueError):
            mix_into_rests(np.full(1000,32000,dtype='int16'),100,[{'samples':np.full(30,2000),'startSeconds':2.1,'gain':1}],[(2,3)])


if __name__=='__main__':unittest.main()
