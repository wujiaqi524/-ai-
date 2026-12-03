import unittest
from soulx_self_reconstruction import validate_pair


class SelfReconstructionTests(unittest.TestCase):
    def test_accepts_identical_complete_same_timeline_metadata(self):
        meta={'text':'晚 风','phoneme':'zh_wan3 zh_feng1','duration':'.5 .5','note_pitch':'60 62','note_type':'2 2','f0':' '.join(['220']*50)}
        self.assertEqual(validate_pair(meta,dict(meta),['zh_wan3','zh_feng1'],1.),1.)

    def test_rejects_mismatched_prompt_or_incomplete_f0(self):
        meta={'text':'晚 风','phoneme':'zh_wan3 zh_feng1','duration':'.5 .5','note_pitch':'60 62','note_type':'2 2','f0':' '.join(['220']*50)}
        with self.assertRaises(ValueError):validate_pair({**meta,'text':'other'},meta,['zh_wan3','zh_feng1'],1.)
        bad={**meta,'f0':'220 220'}
        with self.assertRaises(ValueError):validate_pair(bad,bad,['zh_wan3','zh_feng1'],1.)


if __name__=='__main__':unittest.main()
