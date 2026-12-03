import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import soulx_task as task


class SoulXTaskTests(unittest.TestCase):
    def inputs(self,source):
        source.mkdir(parents=True)
        for name,value in [('request.json',{'lyrics':'test'}),('prompt.json',[{'test':1}]),('target.json',[{'test':2}])]:
            (source/name).write_text(json.dumps(value),encoding='utf-8')

    def test_task_copy_remains_exact_when_next_preparation_changes_shared_inputs(self):
        with tempfile.TemporaryDirectory()as directory:
            root=Path(directory);self.inputs(root/'shared')
            hashes=task.snapshot_inputs(root/'shared',root/'job/inputs')
            old=(root/'shared/target.json').read_bytes()
            (root/'shared/target.json').write_text('[{"next":true}]',encoding='utf-8')
            self.assertEqual((root/'job/inputs/target.json').read_bytes(),old)
            self.assertEqual(task.digest(root/'job/inputs/target.json'),hashes['target.json'])
            with self.assertRaises(FileExistsError):task.snapshot_inputs(root/'shared',root/'job/inputs')

    def test_refuses_source_changing_during_snapshot_and_does_not_create_job_inputs(self):
        with tempfile.TemporaryDirectory()as directory:
            root=Path(directory);self.inputs(root/'shared');real=task.digest
            def changed(file):
                if Path(file).name=='request.json':return 'changed'
                return real(file)
            with patch.object(task,'digest',side_effect=changed),self.assertRaisesRegex(ValueError,'changed during snapshot'):
                task.snapshot_inputs(root/'shared',root/'job/inputs')
            self.assertFalse((root/'job/inputs').exists())

    def result(self,root):
        output=root/'output/fixture';output.mkdir(parents=True)
        audio=output/'sample.wav';audio.write_bytes(b'intact generated audio')
        inputs=output/'inputs';self.inputs(inputs)
        reference=root/'A.wav';reference.write_bytes(b'fixed A reference')
        voice={'id':'A','referenceSha256':task.digest(reference)}
        result={'complete':True,'audio':str(audio),'audioSha256':task.digest(audio),'savedVoice':voice,
            'inputSnapshot':str(inputs),'inputHashes':{name:task.digest(inputs/name)for name in task.INPUT_NAMES},
            'experiment':{'kind':'chat-reference'}}
        return result,reference,voice

    def test_delivery_retry_only_renders_documents_and_never_invokes_synthesis(self):
        with tempfile.TemporaryDirectory()as directory:
            root=Path(directory);result,reference,voice=self.result(root);job=root/'jobs/fixture';job.mkdir(parents=True)
            with patch.object(task,'ROOT',root),patch.object(task,'reference_voice',return_value=(reference,voice)),patch.object(task,'run_stage',return_value={'complete':True})as run:
                task.deliver(job,result,deadline=999999999)
            calls=[call.args[0]for call in run.call_args_list]
            self.assertEqual(len(calls),2)
            self.assertTrue(all('soulx_audition.py'not in ' '.join(command)for command in calls))
            record=json.loads((job/'status.json').read_text(encoding='utf-8'))
            self.assertTrue(record['complete']);self.assertEqual(record['result'],result)

    def test_recovery_refuses_changed_audio_input_or_voice_before_rendering(self):
        with tempfile.TemporaryDirectory()as directory:
            root=Path(directory);result,reference,voice=self.result(root)
            with patch.object(task,'ROOT',root),patch.object(task,'reference_voice',return_value=(reference,voice)):
                task.verify_generated_result(result)
                with self.assertRaises(ValueError):task.verify_generated_result({**result,'savedVoice':{'id':'other','referenceSha256':voice['referenceSha256']}})
                Path(result['audio']).write_bytes(b'corrupt')
                with self.assertRaises(ValueError):task.verify_generated_result(result)
                Path(result['audio']).write_bytes(b'intact generated audio')
                Path(result['inputSnapshot'],'target.json').write_text('[]',encoding='utf-8')
                with self.assertRaises(ValueError):task.verify_generated_result(result)

    def test_failed_delivery_keeps_audio_and_can_retry_without_generation(self):
        with tempfile.TemporaryDirectory()as directory:
            root=Path(directory);result,reference,voice=self.result(root);job=root/'jobs/fixture';job.mkdir(parents=True)
            (job/'status.json').write_text(json.dumps({'complete':False,'result':result}),encoding='utf-8')
            with patch.object(task,'ROOT',root),patch.object(task,'reference_voice',return_value=(reference,voice)),patch.object(task.sys,'argv',['soulx_task','--deliver-job',str(job)]):
                with patch.object(task,'run_stage',side_effect=RuntimeError('fixture render failure')),self.assertRaises(RuntimeError):task.main()
                failed=json.loads((job/'status.json').read_text(encoding='utf-8'))
                self.assertTrue(failed['audioGenerated']);self.assertTrue(failed['deliveryRetryAvailable']);self.assertEqual(failed['result'],result)
                with patch.object(task,'run_stage',return_value={'complete':True})as run:task.main()
                self.assertTrue(all('soulx_audition.py'not in ' '.join(call.args[0])for call in run.call_args_list))
            self.assertTrue(json.loads((job/'status.json').read_text(encoding='utf-8'))['complete'])
            self.assertEqual(Path(result['audio']).read_bytes(),b'intact generated audio')

    def test_generate_passes_private_snapshot_even_when_shared_inputs_change_before_child_read(self):
        with tempfile.TemporaryDirectory()as directory:
            root=Path(directory);result,reference,voice=self.result(root);shared=root/'input';self.inputs(shared)
            seen=[]
            def stage(command,*args,**kwargs):
                if any(str(arg).endswith('soulx_audition.py')for arg in command):
                    copied=Path(command[command.index('--input-dir')+1]);seen.append(copied)
                    (shared/'target.json').write_text('[{"next":true}]',encoding='utf-8')
                    self.assertEqual(json.loads((copied/'target.json').read_text(encoding='utf-8')),[{'test':2}])
                    return result
                return {'complete':True}
            with patch.object(task,'ROOT',root),patch.object(task,'reference_voice',return_value=(reference,voice)),patch.object(task.sys,'argv',['soulx_task','--generate']),patch.object(task,'run_stage',side_effect=stage):task.main()
            self.assertEqual(len(seen),1);self.assertNotEqual(seen[0],shared)
            self.assertTrue((seen[0]/'manifest.json').is_file())


if __name__=='__main__':unittest.main()
