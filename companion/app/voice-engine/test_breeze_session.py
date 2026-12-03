"""Session trust boundary and transport checks; no native inference."""
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import breeze_session as module


class SessionTests(unittest.TestCase):
    def test_live_session_reuses_only_unchanged_files(self):
        session = module.BreezeSession()
        process = Mock()
        process.poll.return_value = None
        session.process, session.identity = process, ('original',)
        with patch.object(module, 'fingerprint', return_value=('original',)), \
                patch.object(module, 'prepare_runtime') as prepare:
            self.assertTrue(session.ensure(Path('unused'), None))
            prepare.assert_not_called()
        with patch.object(module, 'fingerprint', return_value=('changed',)):
            with self.assertRaisesRegex(RuntimeError, 'changed or exited'):
                session.ensure(Path('unused'), None)
        process.terminate.assert_called_once()
        self.assertIsNone(session.process)

    def test_changed_during_full_hash_cannot_start_server(self):
        session = module.BreezeSession()
        with patch.object(module, 'fingerprint', side_effect=[('before',), ('after',)]), \
                patch.object(module, 'prepare_runtime', return_value=Path('unused.exe')), \
                patch.object(module.subprocess, 'Popen') as spawn:
            with self.assertRaisesRegex(RuntimeError, 'during integrity'):
                session.ensure(Path('unused'), None)
            spawn.assert_not_called()

    def test_empty_wrong_or_odd_pcm_never_becomes_audio(self):
        for pcm, rate in [(b'', '24000'), (b'x', '24000'), (b'xx', '48000')]:
            with self.subTest(pcm=pcm, rate=rate), tempfile.TemporaryDirectory() as root:
                session = module.BreezeSession()
                session.rate, session.endpoint = 24000, 'http://127.0.0.1:1'
                response = Mock()
                response.headers.get.side_effect = lambda key: {'X-Sample-Rate': rate, 'X-Sample-Format': 's16le'}[key]
                response.headers.get_content_type.return_value = 'audio/pcm'
                response.read1.side_effect = [pcm, b'']
                response.__enter__ = Mock(return_value=response)
                response.__exit__ = Mock(return_value=False)
                voice_response = Mock()
                voice_response.read.return_value = b'{}'
                voice_response.__enter__ = Mock(return_value=voice_response)
                voice_response.__exit__ = Mock(return_value=False)
                session.http = Mock()
                session.http.open.side_effect = [voice_response, response]
                output = Path(root) / 'sample.wav'
                with patch.object(session, 'ensure', return_value=True), \
                        patch.object(module, 'resolve_voice', return_value={'id': 'fixed'}):
                    with self.assertRaises(RuntimeError):
                        session.generate('hello', '', {'id': 'fixed'}, output, None)
                self.assertFalse(output.exists())

    def test_close_reaps_engine_and_closes_log(self):
        session = module.BreezeSession()
        process = Mock()
        process.poll.return_value = None
        log = io.BytesIO()
        session.process, session.log = process, log
        session.close()
        session.close()
        process.terminate.assert_called_once()
        process.wait.assert_called_once()
        self.assertTrue(log.closed)

    def test_parent_shutdown_cannot_start_another_engine(self):
        session = module.BreezeSession()
        session.shutdown()
        with patch.object(module, 'prepare_runtime') as prepare:
            with self.assertRaisesRegex(RuntimeError, 'shut down'):
                session.ensure(Path('unused'), None)
            prepare.assert_not_called()


if __name__ == '__main__':
    unittest.main()
