import unittest
import numpy as np
from soulx_song_voicing import disputed_frames


class VoicingTests(unittest.TestCase):
    def test_does_not_touch_normal_vibrato_or_unrelated_unvoiced_disagreement(self):
        f=np.array([220,224,219,222,218,220,221,219.])
        mask,jumps=disputed_frames(f,np.zeros(8),np.zeros(8))
        self.assertFalse(mask.any());self.assertEqual(len(jumps),0)

    def test_requires_both_local_jump_and_low_probability_unvoiced_disagreement(self):
        f=np.full(40,220.);f[12:15]=110
        other=f.copy();prob=np.full(40,.9)
        other[12]=0;prob[12]=.01
        other[13]=0;prob[13]=.3
        prob[14]=.01
        other[35]=0;prob[35]=.01
        mask,jumps=disputed_frames(f,other,prob)
        self.assertEqual(np.where(mask)[0].tolist(),[12])
        self.assertEqual(jumps.tolist(),[11,14])

    def test_incomplete_or_invalid_evidence_fails(self):
        for args in [([220,220],[220],[.9,.9]),([220,float('nan')],[220,220],[.9,.9]),([220,110],[0,0],[-1,.1])]:
            with self.assertRaises(ValueError):disputed_frames(*args)


if __name__=='__main__':unittest.main()
