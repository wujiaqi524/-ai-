"""Local Breeze adapter checks without downloading models or running inference."""
import subprocess
import contextlib
import importlib
import io
import json
import threading
import sys
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
import zipfile

from breeze_preview import command, run_cli, timings, resolve_voice, prepare_runtime
from breeze_setup import ROOT, extract_runtime
from resumable import fetch_verified


class BreezeTests(unittest.TestCase):
    def setUp(self):
        cache = ROOT / "cache"
        cache.mkdir(parents=True, exist_ok=True)
        self.temporary = tempfile.TemporaryDirectory(prefix="adapter-test-", dir=cache)
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)

    def test_command_keeps_chinese_and_metacharacters_as_literal_arguments(self):
        text = '鱼片，你回来啦。 & $(not-a-command)'
        args = command(Path('test.exe'), self.root / 'out.wav', text, '温柔的成年女声', 42)
        self.assertEqual(args[args.index('--text') + 1], text)
        self.assertEqual(args[args.index('--instruction') + 1], '温柔的成年女声')
        self.assertEqual(args[args.index('--max-new') + 1], '750')

    def test_verified_installed_runtime_does_not_require_removed_download_cache(self):
        installed = self.root / 'installed'; installed.mkdir()
        with patch('breeze_preview.RUNTIME', installed), patch('breeze_preview.matches', return_value=True), \
                patch('breeze_preview.extract_runtime', return_value=installed / 'breeze-cli.exe') as extract:
            result = prepare_runtime()
        self.assertEqual(result, installed / 'breeze-cli.exe')
        extract.assert_called_once_with(None)

    def test_installed_runtime_verification_failure_is_never_bypassed(self):
        installed = self.root / 'installed'; installed.mkdir()
        with patch('breeze_preview.RUNTIME', installed), patch('breeze_preview.matches', return_value=True), \
                patch('breeze_preview.extract_runtime', side_effect=RuntimeError('modified runtime')):
            with self.assertRaisesRegex(RuntimeError, 'modified runtime'):
                prepare_runtime()

    def test_selected_a_cli_accepts_empty_instruction_with_a_saved_voice(self):
        module = importlib.import_module('breeze_preview')
        identity = {'id': 'fixture', 'sha256': 'fixed'}
        with patch.object(module, 'ROOT', self.root), patch.object(module, 'resolve_voice', return_value=identity), \
                patch.object(module, 'prepare_runtime', return_value='unused.exe'), patch.object(module, 'state'), \
                patch('breeze_catalog.refresh_catalog'), patch.object(sys, 'argv', ['breeze_preview', '--text', '你好']), \
                patch.object(module, 'generate_preview', return_value={'auditoryReview': 'pending'}) as generate, \
                contextlib.redirect_stdout(io.StringIO()):
            module.main()
        self.assertEqual(generate.call_args.args[3], '')
        self.assertEqual(generate.call_args.args[4], 42)
        self.assertEqual(generate.call_args.args[8], identity)

    def test_timings_separate_first_audio_and_generation_stages(self):
        result = timings('time to first audio 190 ms over 9 flushes\n  prompt build 42.0 ms\n  backbone decode 712.3 ms\n  depth decode 1924.3 ms\n  vocoder 279.0 ms\n')
        self.assertEqual(result['engineFirstAudioMs'], 190)
        self.assertEqual(result['depth_decodeMs'], 1924.3)
        self.assertNotIn('processSeconds', result)
        self.assertEqual(timings('no timing measurements'), {})

    def test_fixed_voice_cannot_escape_folder_or_fall_back_when_missing(self):
        with patch('breeze_preview.VOICES', self.root):
            for name in ('../outside', 'a/b', '', 'x' * 65, 'unknown'):
                with self.subTest(name=name), self.assertRaises(ValueError):
                    resolve_voice(name)
            file = self.root / 'main.breeze'
            file.write_bytes(b'wrong format')
            with self.assertRaises(ValueError):
                resolve_voice('main')
            file.write_bytes(b'BRZVtest fixture')
            identity = resolve_voice('main')
            args = command('test.exe', self.root / 'out.wav', '你好', '自然聊天', 42, identity)
            self.assertEqual(args[args.index('--voice') + 1], 'main')
            self.assertEqual(args[args.index('--voices-dir') + 1], str(self.root))
            file.write_bytes(b'BRZVchanged fixture')
            self.assertNotEqual(identity['sha256'], resolve_voice('main')['sha256'])

    def test_default_entrypoints_stop_before_runtime_without_a_reference(self):
        for name in ('breeze_preview', 'breeze_voices'):
            module = importlib.import_module(name)
            error = io.StringIO()
            with patch.object(module, 'resolve_voice', side_effect=ValueError('尚未选择固定音色')), \
                    patch.object(module, 'prepare_runtime') as prepare, \
                    patch.object(sys, 'argv', [name]), contextlib.redirect_stderr(error):
                with self.assertRaises(SystemExit) as stopped:
                    module.main()
                self.assertEqual(stopped.exception.code, 2)
                self.assertIn('尚未选择固定音色', error.getvalue())
                prepare.assert_not_called()

    def test_default_voice_rejects_replaced_file_across_runs(self):
        selection = self.root / 'voice-selection.json'
        selection.write_text(json.dumps({'defaultVoice': 'main'}), encoding='utf-8')
        voice_file = self.root / 'main.breeze'
        voice_file.write_bytes(b'BRZVoriginal fixture')
        with patch('breeze_preview.ROOT', self.root), patch('breeze_preview.VOICES', self.root):
            identity = resolve_voice()
            selection.write_text(json.dumps({'defaultVoice': 'main', 'defaultVoiceSha256': identity['sha256']}), encoding='utf-8')
            self.assertEqual(resolve_voice(), identity)
            voice_file.write_bytes(b'BRZVreplacement fixture')
            with self.assertRaisesRegex(ValueError, '默认音色文件与确认时不同'):
                resolve_voice()

    def test_delivery_suite_uses_one_voice_for_every_delivery(self):
        module = importlib.import_module('breeze_voices')
        voice = {'id': 'main', 'sha256': 'fixed identity'}
        with patch.object(module, 'ROOT', self.root), patch.object(module, 'resolve_voice', return_value=voice), \
                patch.object(module, 'prepare_runtime', return_value='unused.exe'), patch.object(module, 'state'), \
                patch('breeze_catalog.refresh_catalog'), \
                patch.object(module, 'generate_preview', return_value={'savedVoice': voice}) as generate, \
                patch.object(sys, 'argv', ['breeze_voices', '--suite', 'delivery']), contextlib.redirect_stdout(io.StringIO()):
            module.main()
        self.assertEqual(generate.call_count, 3)
        self.assertEqual([call.kwargs['delivery'] for call in generate.call_args_list], ['chat', 'playful', 'caring'])
        for call in generate.call_args_list:
            self.assertEqual(call.kwargs['voice'], voice)
            self.assertNotIn('preset', call.kwargs)

    def test_nonzero_exit_and_timeout_keep_error_logs(self):
        log = self.root / 'failure.log'
        with self.assertRaisesRegex(RuntimeError, 'exited with 7'):
            run_cli([sys.executable, '-c', 'import sys; print("expected adapter failure"); sys.exit(7)'], 10, log)
        self.assertIn('expected adapter failure', log.read_text(encoding='utf-8'))
        with self.assertRaisesRegex(RuntimeError, 'timed out'):
            run_cli([sys.executable, '-c', 'import time; time.sleep(10)'], .05, self.root / 'timeout.log')
        self.assertTrue((self.root / 'timeout.log').is_file())

    def test_cancel_file_stops_running_process_and_keeps_log(self):
        cancel = self.root / 'cancel'
        timer = threading.Timer(.1, cancel.touch)
        timer.start()
        try:
            with self.assertRaises(InterruptedError):
                run_cli([sys.executable, '-u', '-c', 'import time; print("started", flush=True); time.sleep(20)'],
                        30, self.root / 'cancel.log', cancel_file=cancel)
        finally:
            timer.cancel()
            timer.join()
        self.assertTrue((self.root / 'cancel.log').exists())

    def test_archive_traversal_is_rejected_before_extraction(self):
        archive = self.root / 'bad.zip'
        with zipfile.ZipFile(archive, 'w') as package:
            package.writestr('../outside.exe', b'not executable')
        with self.assertRaisesRegex(RuntimeError, 'Unsafe path'):
            extract_runtime(archive, self.root / 'runtime')
        self.assertFalse((self.root / 'outside.exe').exists())

    def test_request_size_is_bounded_before_download(self):
        for request_bytes in (0, -1, True, 4 * 1024 * 1024 + 1):
            with self.subTest(request_bytes=request_bytes), self.assertRaises(ValueError):
                fetch_verified(self.root / 'untouched', 'unused', 1, 'unused', request_bytes=request_bytes)
        self.assertFalse((self.root / 'untouched').exists())
        for workers in (0, 17, True):
            with self.assertRaises(ValueError):
                fetch_verified(self.root / 'untouched', 'unused', 1, 'unused', workers=workers)


if __name__ == '__main__':
    unittest.main()
