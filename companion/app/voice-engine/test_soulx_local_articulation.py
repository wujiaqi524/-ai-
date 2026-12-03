import unittest

from soulx_local_articulation_prepare import repair_local_boundaries,splice_local_phrase


class LocalArticulationTests(unittest.TestCase):
    def test_only_local_boundaries_change_and_f0_stays_identical(self):
        meta = {'text':'前 <SP> 第 一 张 照 片 <SP> 后',
                'duration':'.36 4.08 .30 .20 .24 .42 .38 .24 .30',
                'f0':'unchanged-pitch-curve','phoneme':'unchanged-phones'}
        revised, starts = repair_local_boundaries(meta)
        self.assertEqual(revised['f0'],meta['f0'])
        self.assertEqual(revised['phoneme'],meta['phoneme'])
        def boundaries(m):
            result=[0]
            for d in m['duration'].split():result.append(result[-1]+round(float(d)/.02))
            return result
        old, new = boundaries(meta), boundaries(revised)
        for i in range(len(old)):
            self.assertEqual(new[i],starts.get(i,old[i]))
        self.assertEqual(meta['duration'],'.36 4.08 .30 .20 .24 .42 .38 .24 .30')

    def test_wrong_phrase_rejected(self):
        with self.assertRaises(ValueError):
            repair_local_boundaries({'text':'第 一 首 照 片'})

    def test_local_splice_preserves_other_phrases_and_smooths_join(self):
        import numpy as np
        baseline=np.arange(1000,dtype=np.int16)
        candidate=baseline+1000
        output=splice_local_phrase(baseline,candidate,100,start=2,end=5,fade=.1)
        self.assertTrue(np.array_equal(output[:200],baseline[:200]))
        self.assertTrue(np.array_equal(output[500:],baseline[500:]))
        self.assertEqual(output[200],baseline[200])
        self.assertEqual(output[499],baseline[499])
        self.assertTrue(np.array_equal(output[210:490],candidate[210:490]))

    def test_splice_rejects_short_or_invalid_intervals(self):
        import numpy as np
        with self.assertRaises(ValueError):
            splice_local_phrase(np.ones(10),np.ones(10),100)


if __name__=='__main__':unittest.main()
