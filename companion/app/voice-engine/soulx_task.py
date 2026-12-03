"""Offline SVS readiness check, or one bounded local generation with Markdown delivery."""
import argparse
import json
from pathlib import Path
import sys
import time
import uuid
import hashlib

from model_files import atomic_json
from singing_convert import reference_voice
from singing_task import run_stage,check_cancel
from singing_trial_records import trial_key,TRIAL_KEYS
from soulx_audition import ROOT, ENGINE, digest, check_prepared_input, conditioning_reference


INPUT_NAMES=('request.json','prompt.json','target.json')


def snapshot_inputs(source,destination):
    """Freeze a coherent read and refuse inputs that change while being copied."""
    source=Path(source).resolve(strict=True);destination=Path(destination)
    content={name:(source/name).read_bytes()for name in INPUT_NAMES}
    hashes={name:hashlib.sha256(data).hexdigest()for name,data in content.items()}
    # Detect a preparer updating shared files during this read before starting the model.
    if any(digest(source/name)!=hashes[name]for name in INPUT_NAMES):raise ValueError('Prepared inputs changed during snapshot; retry after preparation completes')
    for name,data in content.items():json.loads(data.decode('utf-8'))
    destination.mkdir(parents=True,exist_ok=False)
    for name,data in content.items():(destination/name).write_bytes(data)
    atomic_json(destination/'manifest.json',{'sourceDirectory':str(source),'inputHashes':hashes,'immutableTaskCopy':True})
    return hashes


def verify_generated_result(result):
    """Verify delivery recovery can only reuse intact local audio and its original inputs."""
    if result.get('complete')is not True:raise ValueError('No completed generation to deliver')
    audio=Path(result['audio']).resolve(strict=True)
    if not audio.is_relative_to((ROOT/'output').resolve())or digest(audio)!=result['audioSha256']:raise ValueError('Generated audio changed or outside SoulX output')
    default,voice=reference_voice()
    if result.get('savedVoice')!={'id':voice['id'],'referenceSha256':voice['referenceSha256']}:raise ValueError('Generated result no longer matches locked A')
    inputs=Path(result['inputSnapshot']).resolve(strict=True)
    if not inputs.is_relative_to(audio.parent):raise ValueError('Input snapshot does not belong to generated audio')
    if set(result['inputHashes'])!=set(INPUT_NAMES):raise ValueError('Incomplete generation input manifest')
    for name,sha in result['inputHashes'].items():
        if digest(inputs/name)!=sha:raise ValueError('Generated input snapshot changed')
    request=json.loads((inputs/'request.json').read_text(encoding='utf-8'))
    reference=conditioning_reference(request,default,voice)
    expected=result.get('conditioningReferenceSha256',voice['referenceSha256'])
    if digest(reference)!=expected:raise ValueError('Conditioning reference changed')


def deliver(job,result,*,deadline,cancel_file=None):
    verify_generated_result(result)
    status_file=job/'status.json'
    publish=result.get('experiment',{}).get('kind')in set(TRIAL_KEYS)-{'rhythm-only'}
    stages=[('diagnostic-delivery','singing_diagnostic.py',['--render-only'],'delivery.log')]
    if publish:stages.append(('singing-list-delivery','singing_audition_catalog.py',[],'singing-list.log'))
    for stage,script,arguments,log in stages:
        atomic_json(status_file,{'complete':False,'stage':stage,'audioGenerated':True,'result':result,'auditoryReview':'pending'})
        run_stage([sys.executable,str(ENGINE/script),*arguments],job/log,deadline=deadline,cancel_file=cancel_file)
    document=ENGINE.parent/'唱歌试听.md'if publish else ENGINE/'singing/diagnostics/分步试听.md'
    atomic_json(status_file,{'complete':True,'stage':'awaiting-review','audioGenerated':True,'result':result,'auditoryReview':'pending',
        'document':str(document),'qqConnected':False})
    return document


def preflight(input_dir=None):
    import soundfile as sf
    reference, voice = reference_voice()
    manifest = json.loads((ROOT / 'source-manifest.json').read_text(encoding='utf-8'))
    runtime = ROOT / 'runtime' / manifest['revision']
    for item in manifest['files']:
        file = (runtime / item['path']).resolve(strict=True)
        if not file.is_relative_to(runtime.resolve()) or digest(file) != item['sha256']:
            raise ValueError('SVS source changed: ' + item['path'])
    model = json.loads((ROOT / 'model-manifest.json').read_text(encoding='utf-8'))
    file = ROOT / 'models/model.pt'
    if file.stat().st_size != model['size'] or digest(file) != model['sha256']:
        raise ValueError('SVS model failed verification')
    phones = json.loads((runtime / 'soulxsinger/utils/phoneme/phone_set.json').read_text(encoding='utf-8'))
    input_dir=Path(input_dir)if input_dir is not None else ROOT/'input'
    request = json.loads((input_dir / 'request.json').read_text(encoding='utf-8'))
    reference=conditioning_reference(request,reference,voice)
    trial_key(request)
    prompt = json.loads((input_dir / 'prompt.json').read_text(encoding='utf-8'))[0]
    target = json.loads((input_dir / 'target.json').read_text(encoding='utf-8'))[0]
    seconds = check_prepared_input(request, prompt, target, phones, voice, sf.info(reference).duration)
    return {'readyToAttemptGeneration': True, 'lyrics': request['lyrics'], 'targetSeconds': seconds,
        'voiceId': voice['id'], 'referenceSha256': voice['referenceSha256'],
        'conditioningReferenceSha256':digest(reference),
        'sourceFilesVerified': len(manifest['files']), 'modelVerified': True,
        'referenceAlignment': 'estimated-not-manually-reviewed', 'singingReview': 'pending',
        'readinessIsNotAudioApproval': True, 'qqConnected': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--check-only', action='store_true')
    mode.add_argument('--generate', action='store_true')
    mode.add_argument('--deliver-job',type=Path,help='Retry Markdown delivery from an existing generated job, without re-synthesis')
    parser.add_argument('--input-dir',type=Path,default=ROOT/'input',help='Prepared inputs; copied into this job before generation')
    parser.add_argument('--timeout', type=int, default=600)
    parser.add_argument('--cancel-file', type=Path)
    args = parser.parse_args()
    if not 30 <= args.timeout <= 1800:
        parser.error('Use a timeout of 30-1800 seconds')
    if args.check_only:
        try:
            result = preflight(args.input_dir)
        except BaseException as error:
            atomic_json(ROOT / 'preflight-status.json', {'readyToAttemptGeneration': False, 'error': str(error), 'qqConnected': False})
            raise
        atomic_json(ROOT / 'preflight-status.json', result)
        print(json.dumps(result, ensure_ascii=False))
        return
    if args.deliver_job:
        job=args.deliver_job.resolve(strict=True)
        if job.parent!=(ROOT/'jobs').resolve():parser.error('Delivery job must be a direct child of SoulX jobs')
        previous=json.loads((job/'status.json').read_text(encoding='utf-8'))
        result=previous.get('result')
        if not isinstance(result,dict):parser.error('This job has no completed audio; generation must finish first')
        # Validate before changing the existing job record.
        verify_generated_result(result)
    else:
        job = ROOT / 'jobs' / (time.strftime('%Y%m%d-%H%M%S') + '-' + uuid.uuid4().hex[:6])
        job.mkdir(parents=True);result=None
    status_file = job / 'status.json'
    deadline = time.monotonic() + args.timeout
    stage='delivery-retry'if args.deliver_job else'input-snapshot'
    try:
        check_cancel(args.cancel_file)
        if not args.deliver_job:
            atomic_json(status_file,{'complete':False,'stage':stage,'audioGenerated':False,'auditoryReview':'pending'})
            hashes=snapshot_inputs(args.input_dir,job/'inputs')
            stage='generation'
            atomic_json(status_file,{'complete':False,'stage':stage,'inputHashes':hashes,'inputDirectory':str(job/'inputs'),'audioGenerated':False,'auditoryReview':'pending'})
            result = run_stage([sys.executable, '-u', str(ENGINE / 'soulx_audition.py'),'--input-dir',str(job/'inputs')], job / 'generation.log',
                               deadline=deadline, cancel_file=args.cancel_file)
        stage='delivery'
        document=deliver(job,result,deadline=deadline,cancel_file=args.cancel_file)
        print(json.dumps({'complete': True, 'audio': result['audio'], 'document': str(document),'job':str(job),
                          'singingReview': 'pending', 'qqConnected': False}, ensure_ascii=False))
    except BaseException as error:
        atomic_json(status_file, {'complete': False, 'stage':stage,'error': str(error),'audioGenerated':result is not None,
                    **({'result':result,'deliveryRetryAvailable':True}if result is not None else{}),
                    'cancelled': isinstance(error, (InterruptedError, KeyboardInterrupt)),
                    'timedOut': isinstance(error, TimeoutError), 'auditoryReview': 'pending', 'qqConnected': False})
        raise


if __name__ == '__main__':
    main()
