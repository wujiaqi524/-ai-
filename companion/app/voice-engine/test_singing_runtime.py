import hashlib
import json
from pathlib import Path
import tempfile
import unittest

from singing_runtime import verified_models


class SingingModelTests(unittest.TestCase):
    def test_only_verified_pinned_files_are_available_to_the_loader(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            audio_model = root / 'models' / 'repo' / 'model.bin'
            audio_model.parent.mkdir(parents=True)
            content = b'fixture model'
            audio_model.write_bytes(content)
            item = {'repo': 'fixture/repo', 'file': 'model.bin', 'path': 'repo/model.bin',
                    'size': len(content), 'digest': hashlib.sha256(content).hexdigest(), 'gitBlob': False}
            manifest = root / 'model-sources.json'
            manifest.write_text(json.dumps({'files': [item]}), encoding='utf-8')
            self.assertEqual(verified_models(root)[('fixture/repo', 'model.bin')], audio_model.resolve())
            audio_model.write_bytes(b'changed model')
            with self.assertRaisesRegex(RuntimeError, 'missing or unverified'):
                verified_models(root)
            audio_model.unlink()
            with self.assertRaisesRegex(RuntimeError, 'missing or unverified'):
                verified_models(root)

    def test_manifest_cannot_load_a_file_outside_singing_models(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            manifest = {'files': [{'repo': 'fixture/repo', 'file': 'model.bin', 'path': '../../outside.bin'}]}
            (root / 'model-sources.json').write_text(json.dumps(manifest), encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'outside singing directory'):
                verified_models(root)


if __name__ == '__main__':
    unittest.main()
