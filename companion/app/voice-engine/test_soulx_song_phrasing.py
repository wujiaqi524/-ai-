import unittest
import numpy as np
from soulx_song_phrasing import phrase_start,refine_starts


class PhraseAnchorTests(unittest.TestCase):
    def test_rejects_isolated_pitch_blip_and_retains_consonant_lead(self):
        f=np.zeros(100);p=np.zeros(100);f[35]=300;p[35]=.9;f[52:58]=220;p[52:58]=.8
        self.assertEqual(phrase_start(f,p,1.,.08),(48,52))

    def test_does_not_turn_a_timestamp_without_acoustic_support_into_an_anchor(self):
        with self.assertRaises(ValueError):phrase_start(np.zeros(100),np.zeros(100),1.,.08)

    def test_longer_consonant_allowance_preserves_earlier_onset(self):
        f=np.zeros(100);p=np.zeros(100);f[52:58]=220;p[52:58]=.8
        self.assertEqual(phrase_start(f,p,1.,.16),(44,52))

    def test_head_repair_preserves_all_later_syllables_and_caps_short_second_syllable(self):
        old=[{'charIndex':0,'startFrame':0,'endFrame':10},{'charIndex':1,'startFrame':10,'endFrame':25},{'charIndex':2,'startFrame':25,'endFrame':40},{'charIndex':3,'startFrame':40,'endFrame':60}]
        proposed=[{'charIndex':0,'startFrame':15,'endFrame':24}]
        result,changes=refine_starts(old,proposed,[{'charOffset':0,'startFrame':15}],60)
        self.assertEqual(result[0],{'charIndex':None,'startFrame':0,'endFrame':15})
        self.assertEqual(result[1],{'charIndex':0,'startFrame':15,'endFrame':20})
        self.assertEqual(result[2],{'charIndex':1,'startFrame':20,'endFrame':25})
        self.assertEqual(result[3:],old[2:])
        self.assertEqual(changes[0]['syllablesRetimed'],2)


if __name__=='__main__':unittest.main()
