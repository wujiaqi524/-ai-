import unittest
import numpy as np
from soulx_reference_realign import align_states


class RealignTests(unittest.TestCase):
    def test_keeps_character_order_and_explicit_quiet_interval(self):
        cost=np.full((2,20),3.)
        cost[0,:7]=-2
        cost[1,12:]=-2
        quiet=np.zeros(20,dtype=bool); quiet[7:12]=True
        path,width=align_states(cost,quiet)
        labels=[None if state==0 or (state-1)%width==width-1 else (state-1)//width for state in path]
        self.assertEqual(labels[:7],[0]*7)
        self.assertEqual(labels[7:12],[None]*5)
        self.assertEqual(labels[12:],[1]*8)
        self.assertTrue(np.all(np.diff(path)>=0))

    def test_too_short_audio_is_rejected(self):
        with self.assertRaises(ValueError):
            align_states(np.zeros((5,4)),np.zeros(4,dtype=bool))


if __name__ == '__main__':
    unittest.main()
