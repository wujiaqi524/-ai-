import unittest
import numpy as np
from soulx_melody_prepare import f0_to_20ms
from soulx_audition import check_prepared_input


class MelodyTests(unittest.TestCase):
    def test_frame_conversion_preserves_unvoiced_zeros_without_interpolation(self):
        raw=np.array([220.,220.,220.,0.,0.,0.,220.,220.])
        self.assertTrue(np.array_equal(f0_to_20ms(raw,.08),[220,0,0,220]))
        with self.assertRaises(ValueError):
            f0_to_20ms(raw,.2)

    def test_melody_requires_both_complete_finite_f0_inputs(self):
        voice={'id':'A','referenceSha256':'same'}
        meta={'phoneme':'zh_wan3 zh_feng1','text':'晚 风','duration':'.5 .5',
              'note_pitch':'60 62','note_type':'2 2','time':[0,1000],'f0':' '.join(['220']*50)}
        request={'lyrics':'晚风','savedVoice':voice,'control':'melody'}
        self.assertEqual(check_prepared_input(request,meta,meta,['zh_wan3','zh_feng1'],voice,1),1)
        for f0 in ['', ' '.join(['220']*49), ' '.join(['nan']*50),' '.join(['0']*50)]:
            with self.assertRaises(ValueError):
                check_prepared_input(request,meta,{**meta,'f0':f0},['zh_wan3','zh_feng1'],voice,1)


if __name__=='__main__':
    unittest.main()
