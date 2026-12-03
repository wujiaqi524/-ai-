import unittest
from voice_limits import require_below_frame_cap


class VoiceLimitTests(unittest.TestCase):
    def test_complete_audio_can_exceed_the_old_thirty_second_budget(self):
        require_below_frame_cap(24000 * 36, 24000)

    def test_near_or_at_the_cap_is_not_exposed_as_a_complete_utterance(self):
        for duration in (59.9, 60, 61):
            with self.assertRaisesRegex(RuntimeError, 'unfinished speech'):
                require_below_frame_cap(int(24000 * duration), 24000)

    def test_invalid_audio_is_rejected(self):
        for samples, rate in ((0, 24000), (100, 0)):
            with self.assertRaises(ValueError):
                require_below_frame_cap(samples, rate)


if __name__ == '__main__':
    unittest.main()
