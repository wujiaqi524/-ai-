import unittest

from soulx_audition import validate_score, check_prepared_input


class ScoreTests(unittest.TestCase):
    def test_precision_choice_is_explicit_and_unknown_values_fail(self):
        voice={'id':'A','referenceSha256':'same'}
        score={'phoneme':'zh_wan3 zh_feng1','text':'晚 风','duration':'.5 .5','note_pitch':'60 62','note_type':'2 2'}
        request={'savedVoice':voice,'lyrics':'晚风','precision':'float32'}
        self.assertEqual(check_prepared_input(request,score,score,['zh_wan3','zh_feng1'],voice,1),1)
        with self.assertRaises(ValueError):
            check_prepared_input({**request,'precision':'int8'},score,score,['zh_wan3','zh_feng1'],voice,1)

    def test_synthesis_steps_reject_invalid_values_before_inference(self):
        voice={'id':'A','referenceSha256':'same'}
        score={'phoneme':'zh_wan3 zh_feng1','text':'晚 风','duration':'.5 .5','note_pitch':'60 62','note_type':'2 2'}
        request={'savedVoice':voice,'lyrics':'晚风','synthesisSteps':50}
        self.assertEqual(check_prepared_input(request,score,score,['zh_wan3','zh_feng1'],voice,1),1)
        for value in [0,65,True,32.5]:
            with self.assertRaises(ValueError):
                check_prepared_input({**request,'synthesisSteps':value},score,score,['zh_wan3','zh_feng1'],voice,1)

    def test_slur_continues_one_lyric_without_counting_as_a_repeated_word(self):
        voice={'id':'A','referenceSha256':'same'}
        score={'text':'晚 晚 风','phoneme':'zh_wan3 zh_wan3 zh_feng1',
               'duration':'.4 .3 .5','note_pitch':'60 62 64','note_type':'2 3 2','time':[0,1200]}
        request={'lyrics':'晚风','savedVoice':voice}
        phones=['<SP>','zh_wan3','zh_feng1']
        self.assertAlmostEqual(check_prepared_input(request,score,score,phones,voice,1.2),1.2)
        for edit in [{'phoneme':'zh_wan3 zh_feng1 zh_feng1'},
                     {'note_type':'3 3 2'}, {'text':'晚 星 风'},
                     {'phoneme':'<SP> zh_wan3 zh_feng1','note_pitch':'0 62 64','note_type':'1 3 2'}]:
            with self.assertRaises(ValueError):
                check_prepared_input(request,score,{**score,**edit},phones,voice,1.2)

    def test_input_rejects_different_voice_lyrics_and_reference_duration(self):
        voice = {'id': 'A', 'referenceSha256': 'reference'}
        score = {'phoneme': 'zh_wan3 zh_feng1', 'duration': '.5 .5', 'time': [0, 1000],
                 'note_pitch': '60 62', 'note_type': '2 2', 'text': '晚 风'}
        request = {'lyrics': '晚风', 'savedVoice': voice}
        phones = ['zh_wan3', 'zh_feng1']
        self.assertEqual(check_prepared_input(request, score, score, phones, voice, 1), 1)
        for change in [{'lyrics': '今天'}, {'savedVoice': {'id': 'B', 'referenceSha256': 'reference'}}]:
            with self.assertRaises(ValueError):
                check_prepared_input({**request, **change}, score, score, phones, voice, 1)
        with self.assertRaises(ValueError):
            check_prepared_input(request, score, score, phones, voice, 2)
        with self.assertRaises(ValueError):
            validate_score({**score, 'time': [0, 1500]}, phones)

    def test_score_rejects_misaligned_phones_rest_notes_and_invalid_duration(self):
        phones = ['<SP>', 'zh_wan3', 'zh_feng1']
        meta = {'phoneme': '<SP> zh_wan3 zh_feng1', 'duration': '.3 .5 .5',
                'note_pitch': '0 60 62', 'note_type': '1 2 2'}
        self.assertAlmostEqual(validate_score(meta, phones), 1.3)
        for key, value in [('duration', '.3 .5'), ('duration', '.3 nan .5'),
                           ('note_pitch', '60 60 62'), ('note_type', '1 1 2'),
                           ('phoneme', '<SP> zh_unknown1 zh_feng1')]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                validate_score({**meta, key: value}, phones)


if __name__ == '__main__':
    unittest.main()
