from copy import deepcopy
import unittest
from singing_trial_records import trial_key,register_trial


class TrialRecordTests(unittest.TestCase):
    def result(self,sha='old'):
        return {'complete':True,'audioSha256':sha,'savedVoice':{'id':'A'},'inputHashes':{'target.json':'score'},'singingReview':'pending'}

    def test_unknown_experiment_is_rejected_instead_of_overwriting_initial_trial(self):
        self.assertEqual(trial_key({}),'scoreSynthesisComparison')
        self.assertEqual(trial_key({'experiment':{'kind':'final-slur'}}),'scoreSlurComparison')
        self.assertEqual(trial_key({'experiment':{'kind':'song-reference'}}),'scoreSongReferenceComparison')
        self.assertEqual(trial_key({'experiment':{'kind':'song-voicing'}}),'scoreSongVoicingComparison')
        self.assertEqual(trial_key({'experiment':{'kind':'song-phrasing'}}),'scoreSongPhrasingComparison')
        self.assertEqual(trial_key({'experiment':{'kind':'song-local-rhythm'}}),'scoreSongLocalRhythmComparison')
        self.assertEqual(trial_key({'experiment':{'kind':'chat-reference'}}),'scoreChatReferenceComparison')
        for value in [{},None,{'kind':'finel-slur'}]:
            with self.assertRaises(ValueError):
                trial_key({'experiment':value})

    def test_new_output_archives_review_without_approving_the_replacement(self):
        key='scoreSlurComparison'
        record={'result':{**self.result(),'singingReview':'rejected'},'userFeedback':'断句怪','auditoryReview':'rejected'}
        state={key:deepcopy(record)}
        self.assertTrue(register_trial(state,key,self.result('new')))
        self.assertEqual(state['scoreTrialHistory'][0]['record'],record)
        self.assertEqual(state[key]['auditoryReview'],'pending')
        record['userFeedback']='changed outside'
        self.assertEqual(state['scoreTrialHistory'][0]['record']['userFeedback'],'断句怪')

    def test_identical_audio_and_inputs_preserve_existing_acceptance(self):
        key='scoreSlurComparison'
        state={key:{'result':self.result(),'auditoryReview':'acceptable-for-further-testing','userFeedback':'还可以'}}
        original=deepcopy(state)
        self.assertFalse(register_trial(state,key,self.result()))
        self.assertEqual(state,original)
        changed=self.result();changed['inputHashes']['target.json']='other'
        self.assertTrue(register_trial(state,key,changed))
        self.assertEqual(state[key]['auditoryReview'],'pending')

    def test_invalid_result_never_mutates_existing_records(self):
        state={'scoreSlurComparison':{'userFeedback':'known'}}
        before=deepcopy(state)
        with self.assertRaises(ValueError):
            register_trial(state,'scoreSlurComparison',{'complete':False})
        self.assertEqual(state,before)


if __name__=='__main__':
    unittest.main()
