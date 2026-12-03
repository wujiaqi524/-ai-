import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import singing_convert
import soulx_audition


class ConversionReferenceTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.engine=Path(self.temp.name);self.default=self.engine/'default.wav';self.default.write_bytes(b'formal A')
        folder=self.engine/'breeze/output/chat';folder.mkdir(parents=True)
        self.audio=folder/'A.wav';self.audio.write_bytes(b'approved same A')
        self.record=folder/'summary.json'
        self.voice={'id':'A','sha256':'saved-A','referenceSha256':soulx_audition.digest(self.default)}
        self.run={'audio':str(self.audio),'savedVoice':{'id':'A','sha256':'saved-A'},'auditoryReview':'approved-by-user','voiceMode':'saved-reference'}
        self.inputs=self.engine/'inputs';self.inputs.mkdir();self.sync()
        self.addCleanup(patch.stopall)
        patch.object(soulx_audition,'ENGINE',self.engine).start()
        patch.object(singing_convert,'reference_voice',return_value=(self.default,self.voice)).start()

    def sync(self):
        self.record.write_text(json.dumps({'runs':[self.run]}),encoding='utf-8')
        request={'experiment':{'kind':'chat-reference'},'conditioningReference':{'audio':str(self.audio),
            'sha256':soulx_audition.digest(self.audio),'record':str(self.record),'recordSha256':soulx_audition.digest(self.record)}}
        req=self.inputs/'request.json';req.write_text(json.dumps(request),encoding='utf-8')
        self.baseline={'savedVoice':{'id':'A','referenceSha256':self.voice['referenceSha256']},
            'inputSnapshot':str(self.inputs),'inputHashes':{'request.json':soulx_audition.digest(req)},
            'conditioningReferenceSha256':soulx_audition.digest(self.audio)}
        self.write_status()

    def write_status(self):
        p=self.engine/'singing/diagnostics/status.json';p.parent.mkdir(parents=True,exist_ok=True)
        p.write_text(json.dumps({'scoreChatReferenceComparison':{'result':self.baseline}}),encoding='utf-8')

    def test_default_reference_is_preserved(self):
        self.assertEqual(singing_convert.conversion_reference(),(self.default,self.voice))

    def test_explicit_approved_same_A_exemplar_is_used(self):
        self.assertEqual(singing_convert.conversion_reference(True),(self.audio,self.voice))

    def test_changed_request_cannot_select_other_reference(self):
        with (self.inputs/'request.json').open('a',encoding='utf-8')as f:f.write(' ')
        with self.assertRaises(ValueError):singing_convert.conversion_reference(True)

    def test_other_saved_identity_is_rejected(self):
        self.baseline['savedVoice']['id']='other';self.write_status()
        with self.assertRaises(ValueError):singing_convert.conversion_reference(True)

    def test_valid_hashes_do_not_bypass_listener_approval(self):
        self.run['auditoryReview']='pending';self.sync()
        with self.assertRaises(ValueError):singing_convert.conversion_reference(True)


if __name__=='__main__':unittest.main()
