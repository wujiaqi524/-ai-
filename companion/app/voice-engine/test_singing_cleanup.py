import unittest
import tempfile
from pathlib import Path
import numpy as np

from singing_cleanup import validate_audio
from singing_diagnostic import check_cleanup_comparison, check_cleanup_conversion
from singing_task import digest


class CleanupTests(unittest.TestCase):
    def test_cleanup_requires_intact_current_source_and_output(self):
        with tempfile.TemporaryDirectory() as directory:
            source, audio = Path(directory) / 'source.wav', Path(directory) / 'clean.wav'
            source.write_bytes(b'original')
            audio.write_bytes(b'cleaned')
            candidate = {'complete': True, 'source': str(source), 'audio': str(audio),
                         'sourceSha256': digest(source), 'audioSha256': digest(audio)}
            check_cleanup_comparison(source, candidate)
            audio.write_bytes(b'replaced')
            with self.assertRaises(ValueError):
                check_cleanup_comparison(source, candidate)

    def test_cleaned_conversion_keeps_voice_pitch_and_guidance(self):
        baseline = {'complete': True, 'savedVoice': {'id': 'A'}, 'seed': 42, 'steps': 30,
                    'semitones': 0, 'inferenceCfgRate': .3, 'source': 'original.wav'}
        cleaned = {'audio': 'cleaned.wav'}
        candidate = {**baseline, 'source': 'cleaned.wav'}
        check_cleanup_conversion(baseline, candidate, cleaned)
        for key, value in [('savedVoice', {'id': 'B'}), ('semitones', -8), ('inferenceCfgRate', .7),
                           ('source', 'other.wav'), ('technicalTest', True)]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                check_cleanup_conversion(baseline, {**candidate, key: value}, cleaned)

    def test_valid_cleanup_preserves_duration_and_rejects_invalid_audio(self):
        audio = np.full((44100, 2), .1, dtype=np.float32)
        self.assertEqual(validate_audio(audio, 44100, 1)['durationSeconds'], 1)
        for invalid, seconds in [(audio, 2), (audio * 0, 1), (audio * 11, 1),
                                 (audio + np.nan, 1), (audio[:, 0], 1)]:
            with self.assertRaises(ValueError):
                validate_audio(invalid, 44100, seconds)


if __name__ == '__main__':
    unittest.main()
