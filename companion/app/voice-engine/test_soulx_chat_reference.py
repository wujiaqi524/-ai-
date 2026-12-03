import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import soulx_audition as audition


class ChatReferenceTests(unittest.TestCase):
    def test_requires_approved_same_saved_identity_and_unchanged_provenance(self):
        with tempfile.TemporaryDirectory()as directory:
            engine=Path(directory);folder=engine/'breeze/output/chat';folder.mkdir(parents=True)
            audio=folder/'A.wav';audio.write_bytes(b'same A audio')
            record=folder/'summary.json';voice={'id':'A','sha256':'saved-identity','referenceSha256':'original'}
            run={'audio':str(audio),'savedVoice':{'id':'A','sha256':'saved-identity'},'auditoryReview':'approved-by-user','voiceMode':'saved-reference'}
            def request(run):
                record.write_text(json.dumps({'runs':[run]}),encoding='utf-8')
                return {'experiment':{'kind':'chat-reference'},'conditioningReference':{'audio':str(audio),'sha256':audition.digest(audio),'record':str(record),'recordSha256':audition.digest(record)}}
            with patch.object(audition,'ENGINE',engine):
                req=request(run);self.assertEqual(audition.conditioning_reference(req,engine/'default.wav',voice),audio)
                for bad in [{**run,'auditoryReview':'pending'},{**run,'savedVoice':{'id':'other','sha256':'other'}},{**run,'voiceMode':'text-design'}]:
                    with self.assertRaises(ValueError):audition.conditioning_reference(request(bad),engine/'default.wav',voice)
                req=request(run);audio.write_bytes(b'changed audio')
                with self.assertRaises(ValueError):audition.conditioning_reference(req,engine/'default.wav',voice)

    def test_existing_trials_keep_default_and_other_experiments_cannot_override(self):
        default=Path('default.wav')
        self.assertEqual(audition.conditioning_reference({},default,{}),default)
        with self.assertRaises(ValueError):audition.conditioning_reference({'conditioningReference':{},'experiment':{'kind':'song-local-rhythm'}},default,{})


if __name__=='__main__':unittest.main()
