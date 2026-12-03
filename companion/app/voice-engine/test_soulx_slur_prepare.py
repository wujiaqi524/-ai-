import unittest
from soulx_slur_prepare import split_final_slur


class SlurPreparationTests(unittest.TestCase):
    def test_split_preserves_pitch_and_duration_without_modifying_baseline(self):
        score={'text':'呀 <SP>','phoneme':'zh_ya5 <SP>','note_pitch':'60 0','note_type':'2 1','duration':'.85 .35'}
        snapshot=dict(score)
        result=split_final_slur(score)
        self.assertEqual(score,snapshot)
        self.assertEqual(result['note_type'],'2 3 1')
        self.assertEqual(result['note_pitch'],'60 60 0')
        self.assertAlmostEqual(sum(map(float,result['duration'].split())),1.2)
        for value in [0,.84,1]:
            with self.assertRaises(ValueError):
                split_final_slur(score,continuation=value)


if __name__=='__main__':
    unittest.main()
