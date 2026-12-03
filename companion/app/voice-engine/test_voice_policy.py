import json
from pathlib import Path
import tempfile
import unittest

from voice_policy import require_reviewed_voice, require_selected_request, voice_delivery_instruction


class VoicePolicyTests(unittest.TestCase):
    def test_delivery_overrides_are_bound_to_selected_voice_and_keep_other_delivery_defaults(self):
        identity = {'id': 'fixed', 'sha256': 'fixed hash'}
        profile = {'schemaVersion': 2, 'mode': 'selectable', 'switchingEnabled': True, 'revision': 1,
                   'voice': identity, 'activeAuthorization': {'type': 'owner-selection'},
                   'voices': [{**identity, 'enabled': True, 'technicalVerified': True,
                               'deliveryInstructions': {'chat': 'Relaxed connected speech.'}}]}
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / 'profile.json'
            def save():
                file.write_text(json.dumps(profile), encoding='utf-8')
            save()
            self.assertEqual(voice_delivery_instruction(identity, 'chat', '', file), 'Relaxed connected speech.')
            self.assertEqual(voice_delivery_instruction(identity, 'caring', 'caring default', file), 'caring default')
            paced = voice_delivery_instruction(identity, 'chat', '', file, text='这句正常说完。')
            self.assertTrue(paced.startswith('Relaxed connected speech.'))
            self.assertIn('正常日常语速', paced)
            self.assertIn('不额外重复字词', paced)
            self.assertLessEqual(len(paced), 500)
            self.assertEqual(json.loads(file.read_text(encoding='utf-8')), profile)
            for invalid in ['', 1, 'a' * 301]:
                with self.assertRaises(ValueError):
                    voice_delivery_instruction(identity, 'chat', '', file, text=invalid)
            for other in ({**identity, 'id': 'other'}, {**identity, 'sha256': 'changed'}):
                with self.assertRaises(ValueError):
                    voice_delivery_instruction(other, 'chat', '', file)
            for bad in ([], 'x' * 251):
                profile['voices'][0]['deliveryInstructions']['chat'] = bad
                save()
                with self.assertRaises(ValueError):
                    voice_delivery_instruction(identity, 'chat', '', file)
            profile['voices'][0].pop('deliveryInstructions')
            save()
            self.assertEqual(voice_delivery_instruction(identity, 'chat', '', file), '')

    def test_selected_voice_can_be_enabled_without_forging_listening_approval(self):
        identity = {'id': 'cute', 'sha256': 'fixed hash'}
        profile = {'schemaVersion': 2, 'mode': 'selectable', 'switchingEnabled': True, 'revision': 2,
                   'voice': {**identity, 'label': 'cute'}, 'activeAuthorization': {'type': 'user-requested-style'},
                   'voices': [{**identity, 'enabled': True, 'technicalVerified': True, 'listeningReview': 'pending'}]}
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder) / 'profile.json'
            file.write_text(json.dumps(profile), encoding='utf-8')
            self.assertEqual(require_reviewed_voice(identity, profile_file=file), identity)
            self.assertEqual(require_selected_request(identity, {**identity, 'revision': 2}, file), 2)
            for expected in [{**identity, 'revision': 1}, {**identity, 'id': 'other'}]:
                with self.assertRaises(ValueError):
                    require_selected_request(identity, expected, file)
            with self.assertRaises(ValueError):
                require_reviewed_voice(identity, 'singing', file)
            profile['voices'][0]['technicalVerified'] = False
            file.write_text(json.dumps(profile), encoding='utf-8')
            with self.assertRaises(ValueError):
                require_reviewed_voice(identity, profile_file=file)

    def test_review_is_bound_to_identity_and_use(self):
        identity = {'id': 'fixture', 'sha256': 'reviewed hash'}
        profile = {'schemaVersion': 1, 'mode': 'single', 'switchingEnabled': False, 'voice': identity,
                   'reviews': {'speech': {'status': 'approved'}, 'singing': {'status': 'pending'}}}
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder) / 'profile.json'
            file.write_text(json.dumps(profile), encoding='utf-8')
            self.assertEqual(require_reviewed_voice(identity, profile_file=file), identity)
            for voice, kind in [(identity, 'singing'), ({**identity, 'sha256': 'changed'}, 'speech'),
                                ({**identity, 'id': 'other'}, 'speech'), (identity, 'unknown')]:
                with self.subTest(voice=voice, kind=kind), self.assertRaises(ValueError):
                    require_reviewed_voice(voice, kind, file)
            profile['reviews']['speech']['status'] = 'pending'
            file.write_text(json.dumps(profile), encoding='utf-8')
            with self.assertRaises(ValueError):
                require_reviewed_voice(identity, profile_file=file)


if __name__ == '__main__':
    unittest.main()
