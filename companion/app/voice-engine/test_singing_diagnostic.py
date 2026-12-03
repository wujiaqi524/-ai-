import json
import hashlib
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import singing_diagnostic as diagnostic


class DiagnosticTests(unittest.TestCase):
    def test_guidance_comparison_rejects_other_changed_conditions(self):
        baseline = {'complete': True, 'source': 'source.wav', 'savedVoice': {'id': 'A'},
                    'seed': 42, 'steps': 30, 'semitones': 0}
        candidate = {**baseline, 'inferenceCfgRate': .3}
        diagnostic.check_guidance_comparison(baseline, candidate)
        for key, value in [('source', 'other.wav'), ('savedVoice', {'id': 'B'}), ('seed', 1),
                           ('steps', 50), ('semitones', -8), ('autoF0Adjust', True),
                           ('lengthAdjust', .8), ('complete', False), ('inferenceCfgRate', float('nan')),
                           ('inferenceCfgRate', .7)]:
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                diagnostic.check_guidance_comparison(baseline, {**candidate, key: value})

    def test_chinese_render_uses_current_excerpt_without_english_findings(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / 'diagnostics'
            root.mkdir()
            audio = root / 'excerpt.wav'
            audio.touch()
            reference = root.parent / 'reference.wav'
            reference.touch()
            voice = {'id': 'A', 'referenceSha256': 'test-reference'}
            source = {'language': 'zh-CN', 'excerpt': str(audio), 'excerptSeconds': 14,
                      'excerptStartSeconds': 55, 'title': '中文测试', 'author': '测试',
                      'license': '本地诊断', 'page': 'https://example.com/song'}
            result = {'audio': str(audio), 'separation': {'vocals': str(audio)},
                      'conversion': {'audio': str(audio), 'source': str(audio), 'savedVoice': voice,
                                     'seed': 42, 'steps': 30, 'semitones': 0}}
            candidate = {**result['conversion'], 'complete': True, 'inferenceCfgRate': .3}
            score = {'complete': True, 'audio': str(audio), 'audioSha256': hashlib.sha256(b'').hexdigest(),
                     'savedVoice': voice, 'lyrics': '中文原创',
                     'sourceType': 'original-lyrics-and-score-direct-SVS-not-voice-conversion'}
            rhythm = {**score, 'experiment': {'kind': 'rhythm-only', 'baselineAudioSha256': score['audioSha256']}}
            (root / 'source.json').write_text(json.dumps(source), encoding='utf-8')
            (root.parent / 'audition-preferences.json').write_text(json.dumps({'accompaniment': False, 'auditionFormat': 'html'}), encoding='utf-8')
            (root / 'status.json').write_text(json.dumps({'complete': True, 'result': result,
                'userFeedback': {'conversionAccepted': False},
                'guidanceComparison': {'result': candidate},
                'scoreSynthesisComparison': {'result': score},
                'scoreRhythmComparison': {'result': rhythm},
                'scoreSongReferenceComparison': {'result': {**score, 'sourceType': 'song-reference'}, 'auditoryReview': 'pending'},
                'scoreSongVoicingComparison': {'result': {**score, 'sourceType': 'song-voicing'}, 'auditoryReview': 'pending'},
                'scoreSongPhrasingComparison': {'result': {**score, 'sourceType': 'song-phrasing'}, 'auditoryReview': 'pending'},
                'scoreSongLocalRhythmComparison': {'result': {**score, 'sourceType': 'song-local-rhythm'}, 'auditoryReview': 'pending'},
                'scoreChatReferenceComparison': {'result': {**score, 'sourceType': 'chat-reference'}, 'auditoryReview': 'pending'},
                'scoreTrialHistory':[{'key':'scoreRhythmComparison','record':{'userFeedback':'旧版不通过'}}]}), encoding='utf-8')
            with patch.object(diagnostic, 'ROOT', root), patch.object(sys, 'argv', ['diagnostic', '--render-only']), \
                    patch.dict(sys.modules, {'breeze_catalog': SimpleNamespace(update_catalog=lambda: None)}), \
                    patch('singing_convert.reference_voice', return_value=(reference, voice)), \
                    patch.object(diagnostic, 'execute') as execute:
                diagnostic.main()
                execute.assert_not_called()
            document = (root / '分步试听.md').read_text(encoding='utf-8')
            page = (root / '分步试听.html').read_text(encoding='utf-8')
            for text in (document, page):
                self.assertIn('55–69秒', text)
                self.assertNotIn('12–26秒', text)
                self.assertNotIn('英文曲目用于排查', text)
                self.assertNotIn('4. 原调最终混音', text)
                self.assertNotIn('1. 原始演唱片段', text)
                self.assertIn('未通过，问题对照', text)
                self.assertIn('不要求模仿原唱', text)
                self.assertIn('3C.', text)
                self.assertIn('固定音色说话参考', text)
                self.assertIn('5.', text)
                self.assertIn('5B.', text)
            self.assertNotIn('原调转换基本保留原唱音高', document)
            self.assertIn('字头是否丢失', document)
            status = json.loads((root / 'status.json').read_text(encoding='utf-8'))
            self.assertFalse(status['userFeedback']['conversionAccepted'])
            self.assertEqual(status['auditoryReview'], 'needs-improvement')
            self.assertEqual(status['guidanceComparison']['result'], candidate)
            self.assertIn('data-sync="false"', page)
            self.assertIn('<details>', page)
            self.assertEqual(status['scoreSynthesisComparison']['result'], score)
            self.assertEqual(status['scoreRhythmComparison']['result'], rhythm)
            with self.assertRaises(ValueError):
                diagnostic.check_score_synthesis({**score, 'savedVoice': {'id': 'other'}}, voice)
            (root.parent / 'audition-preferences.json').write_text(json.dumps({'accompaniment': False, 'auditionFormat': 'markdown'}), encoding='utf-8')
            with patch.object(diagnostic, 'ROOT', root), patch.object(sys, 'argv', ['diagnostic', '--render-only']), \
                    patch.dict(sys.modules, {'breeze_catalog': SimpleNamespace(update_catalog=lambda: None)}), \
                    patch('singing_convert.reference_voice', return_value=(reference, voice)):
                diagnostic.main()
            self.assertFalse((root / '分步试听.html').exists())
            markdown = (root / '分步试听.md').read_text(encoding='utf-8')
            self.assertNotIn('.html)', markdown)
            refreshed = json.loads((root / 'status.json').read_text(encoding='utf-8'))
            self.assertNotIn('player', refreshed)
            self.assertEqual(refreshed['scoreRhythmComparison']['result'], rhythm)
            self.assertEqual(refreshed['scoreSongReferenceComparison']['result']['sourceType'], 'song-reference')
            self.assertEqual(refreshed['scoreSongReferenceComparison']['auditoryReview'], 'pending')
            self.assertEqual(refreshed['scoreSongVoicingComparison']['result']['sourceType'], 'song-voicing')
            self.assertEqual(refreshed['scoreSongPhrasingComparison']['result']['sourceType'], 'song-phrasing')
            self.assertEqual(refreshed['scoreSongLocalRhythmComparison']['result']['sourceType'], 'song-local-rhythm')
            self.assertEqual(refreshed['scoreChatReferenceComparison']['result']['sourceType'], 'chat-reference')
            self.assertEqual(refreshed['scoreTrialHistory'][0]['record']['userFeedback'],'旧版不通过')
            audio.unlink()
            with patch.object(diagnostic,'ROOT',root),patch.object(sys,'argv',['diagnostic','--render-only']), \
                    patch('singing_convert.reference_voice',return_value=(reference,voice)), self.assertRaises(FileNotFoundError):
                diagnostic.main()
            failed=json.loads((root/'status.json').read_text(encoding='utf-8'))
            self.assertFalse(failed['complete'])
            self.assertEqual(failed['scoreTrialHistory'],refreshed['scoreTrialHistory'])
            self.assertEqual(failed['scoreRhythmComparison'],refreshed['scoreRhythmComparison'])
            self.assertEqual(failed['scoreSongReferenceComparison'],refreshed['scoreSongReferenceComparison'])
            self.assertEqual(failed['scoreSongVoicingComparison'],refreshed['scoreSongVoicingComparison'])
            self.assertEqual(failed['scoreSongPhrasingComparison'],refreshed['scoreSongPhrasingComparison'])
            self.assertEqual(failed['scoreSongLocalRhythmComparison'],refreshed['scoreSongLocalRhythmComparison'])
            self.assertEqual(failed['scoreChatReferenceComparison'],refreshed['scoreChatReferenceComparison'])


if __name__ == '__main__':
    unittest.main()
