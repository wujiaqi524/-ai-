import unittest
import numpy as np
from singing_gentle_cleanup import gentle_cleanup


class CleanupTests(unittest.TestCase):
    def test_zero_setting_reconstructs_audio_and_shaped_filter_reduces_high_band(self):
        rate=24000;t=np.arange(rate)/rate
        audio=(.15*np.sin(2*np.pi*300*t)+.03*np.sin(2*np.pi*9000*t)).astype('float32')
        same,_=gentle_cleanup(audio,rate,0)
        self.assertLess(float(np.max(np.abs(audio-same))),1e-6)
        out,stats=gentle_cleanup(audio,rate)
        self.assertEqual(len(out),len(audio))
        self.assertAlmostEqual(stats['sourceRms'],stats['outputRms'],places=6)
        ratio=lambda x: abs(np.fft.rfft(x)[9000])/abs(np.fft.rfft(x)[300])
        self.assertLess(ratio(out),ratio(audio))
        self.assertTrue(np.isfinite(out).all())

    def test_impulse_is_not_shifted_and_bad_audio_is_rejected(self):
        audio=np.zeros(24000,dtype='float32');audio[12000]=.5
        out,_=gentle_cleanup(audio,24000)
        self.assertEqual(np.argmax(np.abs(out)),12000)
        for invalid in [audio*0,audio+np.nan]:
            with self.assertRaises(ValueError):
                gentle_cleanup(invalid,24000)
        with self.assertRaises(ValueError):
            gentle_cleanup(audio,24000,8)


if __name__=='__main__':
    unittest.main()
