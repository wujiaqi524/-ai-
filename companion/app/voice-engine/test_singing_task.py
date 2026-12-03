import hashlib
import json
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from singing_task import cached_result, excerpt_bounds, run_stage
import singing_task


class SingingTaskTests(unittest.TestCase):
    def test_vocals_only_default_preserves_pcm_and_explicit_mix_has_separate_cache(self):
        import numpy as np
        import soundfile as sf
        from singing_mix import mix_files
        with tempfile.TemporaryDirectory()as directory:
            root=Path(directory);(root/'models/demucs').mkdir(parents=True)
            (root/'model-sources.json').write_text('{}',encoding='utf-8');(root/'models/demucs/manifest.json').write_text('{}',encoding='utf-8')
            samples=(np.sin(np.arange(8000)*.13)*.15).astype('float32')
            source=root/'source.wav';converted=root/'converted.wav';accompaniment=root/'accompaniment.wav'
            sf.write(source,samples,8000);sf.write(converted,samples,8000);sf.write(accompaniment,samples*.3,8000)
            voice={'id':'A','referenceSha256':'same-A'}
            stages=[{'complete':True,'vocals':str(source),'accompaniment':str(accompaniment)},
                    {'complete':True,'audio':str(converted),'savedVoice':voice}]
            with patch.object(singing_task,'ROOT',root),patch.object(singing_task,'reference_voice',return_value=(source,voice)):
                with patch.object(singing_task,'run_stage',side_effect=stages),patch('singing_mix.mix_files')as mixing:
                    clean=singing_task.execute(source,seconds=1)
                    mixing.assert_not_called()
                self.assertFalse(clean['accompanimentIncluded']);self.assertEqual(clean['outputMode'],'vocals-only')
                self.assertEqual(Path(clean['audio']).read_bytes(),converted.read_bytes())
                with patch.object(singing_task,'run_stage')as run:
                    cached=singing_task.execute(source,seconds=1);self.assertTrue(cached['cached']);run.assert_not_called()
                with patch.object(singing_task,'run_stage',side_effect=stages),patch('singing_mix.mix_files',wraps=mix_files)as mixing:
                    mixed=singing_task.execute(source,seconds=1,accompaniment=True)
                    self.assertEqual(mixing.call_count,1)
                self.assertTrue(mixed['accompanimentIncluded']);self.assertNotEqual(clean['cacheKey'],mixed['cacheKey'])

    def test_excerpt_requires_real_bounds_and_never_guesses_chorus(self):
        self.assertEqual(excerpt_bounds(10, 20, 60, 'excerpt'), (10, 20))
        for start, seconds in [(-1, 5), (0, 31), (59, 5), (float('nan'), 5)]:
            with self.subTest(start=start, seconds=seconds), self.assertRaises(ValueError):
                excerpt_bounds(start, seconds, 60, 'excerpt')
        with self.assertRaisesRegex(ValueError, 'Chorus location'):
            excerpt_bounds(10, 20, 60, 'chorus')

    def test_cache_requires_intact_audio_and_exact_identity(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            audio = root / 'mixed.wav'; audio.write_bytes(b'fixture audio')
            result = {'complete': True, 'cacheKey': 'identity', 'audio': str(audio),
                      'audioSha256': hashlib.sha256(audio.read_bytes()).hexdigest(), 'singingReview': 'pending'}
            (root / 'result.json').write_text(json.dumps(result), encoding='utf-8')
            self.assertTrue(cached_result(root, 'identity')['cached'])
            self.assertIsNone(cached_result(root, 'other-identity'))
            audio.write_bytes(b'corrupt audio')
            self.assertIsNone(cached_result(root, 'identity'))

    def test_stage_parses_complete_result_but_not_partial_or_failed_process(self):
        with tempfile.TemporaryDirectory() as directory:
            log = Path(directory) / 'stage.log'
            result = run_stage([sys.executable, '-c', 'print(\'loading...\'); print(\'{"complete":true,"fixture":42}\')'],
                               log, deadline=time.monotonic() + 10)
            self.assertEqual(result['fixture'], 42)
            with self.assertRaises(RuntimeError):
                run_stage([sys.executable, '-c', 'print(\'{"complete":false}\')'], log, deadline=time.monotonic() + 10)
            with self.assertRaisesRegex(RuntimeError, 'exited with 7'):
                run_stage([sys.executable, '-c', 'print(\'{"complete":true}\'); raise SystemExit(7)'], log, deadline=time.monotonic() + 10)

    def test_timeout_and_cancel_stop_child_before_return(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            slow = [sys.executable, '-c', 'import time; time.sleep(20)']
            with self.assertRaises(TimeoutError):
                run_stage(slow, root / 'timeout.log', deadline=time.monotonic() + .05)
            cancel = root / 'cancel'
            timer = threading.Timer(.1, cancel.touch); timer.start()
            try:
                with self.assertRaises(InterruptedError):
                    run_stage(slow, root / 'cancel.log', deadline=time.monotonic() + 10, cancel_file=cancel)
            finally:
                timer.cancel(); timer.join()
            self.assertTrue((root / 'cancel.log').exists())


if __name__ == '__main__':
    unittest.main()
