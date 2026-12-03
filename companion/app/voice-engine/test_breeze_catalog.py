"""Index real result manifests without running inference or touching the user's index."""
import json
from pathlib import Path
import tempfile
import unittest

from breeze_catalog import update_catalog


class CatalogTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.app = Path(temporary.name)
        self.root = self.app / 'voice-engine' / 'breeze'
        self.root.mkdir(parents=True)
        self.catalog = self.app / '试听.md'
        self.identity = {'id': 'main', 'sha256': 'confirmed hash'}
        self.write_selection('main', 'confirmed hash')

    def write_selection(self, name, digest):
        (self.root / 'voice-selection.json').write_text(json.dumps({'defaultVoice': name, 'defaultVoiceSha256': digest}), encoding='utf-8')

    def result(self, name, *, complete=True, identity=None, exists=True, outside=False):
        folder = self.root / 'output' / name
        folder.mkdir(parents=True)
        audio = (self.app if outside else folder) / 'sample.wav'
        if exists:
            audio.write_bytes(b'fixture; not decoded by the catalog')
        run = {'voiceMode': 'saved-reference', 'savedVoice': identity or self.identity,
               'audio': str(audio), 'text': '你好 | <test>', 'durationSeconds': 2, 'delivery': 'caring'}
        (folder / 'summary.json').write_text(json.dumps({'complete': complete, 'expectedRuns': 1, 'runs': [run]}), encoding='utf-8')

    def test_only_complete_existing_audio_of_default_voice_is_linked(self):
        self.result('valid sample')
        self.result('incomplete', complete=False)
        self.result('missing', exists=False)
        self.result('different-voice', identity={'id': 'other', 'sha256': 'other'})
        self.result('replaced', identity={'id': 'main', 'sha256': 'changed'})
        self.result('outside', outside=True)
        invalid = self.root / 'output' / 'invalid'
        invalid.mkdir()
        (invalid / 'summary.json').write_text('broken json', encoding='utf-8')
        self.assertTrue(update_catalog(self.root, self.catalog))
        text = self.catalog.read_text(encoding='utf-8')
        self.assertIn('valid%20sample/sample.wav', text)
        self.assertIn('你好 \\| &lt;test&gt;', text)
        self.assertEqual(text.count('sample.wav'), 1)

    def test_without_default_keeps_candidate_document(self):
        self.write_selection(None, None)
        self.catalog.write_text('candidate links', encoding='utf-8')
        self.assertFalse(update_catalog(self.root, self.catalog))
        self.assertEqual(self.catalog.read_text(encoding='utf-8'), 'candidate links')

    def test_rejected_singing_is_not_recommended_even_with_stale_completed_stage(self):
        ace = self.root.parent / 'singing' / 'ace'
        ace.mkdir(parents=True)
        (ace / 'audition-status.json').write_text(json.dumps({
            'complete': True, 'stage': 'awaiting-review', 'singingReview': 'rejected',
            'audio': str(ace / 'rejected.wav'),
        }), encoding='utf-8')
        update_catalog(self.root, self.catalog)
        text = self.catalog.read_text(encoding='utf-8')
        self.assertIn('历史20秒演唱试听未通过', text)
        self.assertNotIn('点击播放新演唱试听', text)
        self.assertNotIn('rejected.wav', text)

    def test_refresh_removes_links_to_deleted_audio(self):
        self.result('valid')
        update_catalog(self.root, self.catalog)
        (self.root / 'output' / 'valid' / 'sample.wav').unlink()
        update_catalog(self.root, self.catalog)
        text = self.catalog.read_text(encoding='utf-8')
        self.assertNotIn('sample.wav', text)
        self.assertIn('当前没有可用的完整试听结果', text)


if __name__ == '__main__':
    unittest.main()
