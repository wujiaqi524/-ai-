"""Synthesize one original Mandarin score with the locked A speech reference."""
import hashlib
import argparse
import json
import os
from pathlib import Path
import sys
import time
import uuid

from model_files import atomic_json
from singing_convert import reference_voice
from singing_trial_records import trial_key,register_trial

ENGINE = Path(__file__).resolve().parent
ROOT = ENGINE / 'singing' / 'soulx'


def digest(file):
    with Path(file).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def conditioning_reference(request,default_reference,voice):
    """Allow an isolated same-A approved chat exemplar, without changing the saved identity."""
    choice=request.get('conditioningReference')
    if choice is None:return default_reference
    if request.get('experiment',{}).get('kind')not in ('chat-reference','local-articulation'):raise ValueError('Alternate reference requires an explicit same-A reference experiment')
    path=Path(choice['audio']).resolve(strict=True);record=Path(choice['record']).resolve(strict=True)
    allowed=(ENGINE/'breeze/output').resolve()
    if not path.is_relative_to(allowed)or not record.is_relative_to(allowed):raise ValueError('Chat exemplar outside Breeze outputs')
    if digest(path)!=choice['sha256']or digest(record)!=choice['recordSha256']:raise ValueError('Chat exemplar or provenance changed')
    summary=json.loads(record.read_text(encoding='utf-8'))
    run=next((r for r in summary.get('runs',[])if Path(r.get('audio','')).resolve()==path),None)
    if not run or run.get('savedVoice')!={'id':voice['id'],'sha256':voice['sha256']}or run.get('auditoryReview')!='approved-by-user' or run.get('voiceMode')!='saved-reference':raise ValueError('Chat exemplar must be an approved saved-A recording')
    return path


def validate_score(meta, phoneset):
    import math
    phones = meta['phoneme'].split()
    durations = list(map(float, meta['duration'].split()))
    pitches = list(map(int, meta['note_pitch'].split()))
    types = list(map(int, meta['note_type'].split()))
    if not len(phones) == len(durations) == len(pitches) == len(types) or not phones:
        raise ValueError('Score lengths do not match')
    if any(phone not in phoneset for phone in phones):
        raise ValueError('Score contains an unknown phone')
    if any(not math.isfinite(x) or x < .019 for x in durations) or not 1 <= sum(durations) <= 30:
        raise ValueError('Invalid score duration')
    if 'time' in meta:
        timing = meta['time']
        if (len(timing) != 2 or not all(isinstance(x, (float, int)) and math.isfinite(x) for x in timing)
                or not 0 <= timing[0] < timing[1]
                or abs((timing[1] - timing[0]) / 1000 - sum(durations)) > .02):
            raise ValueError('Score timeline does not match syllable durations')
    for index,(phone, pitch, kind) in enumerate(zip(phones, pitches, types)):
        if phone == '<SP>':
            if pitch != 0 or kind != 1:
                raise ValueError('Invalid rest')
        elif not 1 <= pitch <= 127 or kind not in (2, 3):
            raise ValueError('Invalid sung syllable')
        if kind == 3 and (index==0 or types[index-1] not in (2,3) or phone!=phones[index-1]):
            raise ValueError('Slur must continue the preceding voiced syllable')
    return sum(durations)


def check_prepared_input(request, prompt, target, phones, voice, reference_seconds):
    import math
    control=request.get('control','score')
    if control not in ('score','melody'):
        raise ValueError('Unknown SVS control mode')
    steps=request.get('synthesisSteps',32)
    if type(steps) is not int or not 16<=steps<=64:
        raise ValueError('Use integer synthesis steps between 16 and 64')
    if request.get('precision','float16') not in ('float16','float32'):
        raise ValueError('Unknown synthesis precision')
    if request['savedVoice']['id'] != voice['id'] or request['savedVoice']['referenceSha256'] != voice['referenceSha256']:
        raise ValueError('Prepared score no longer matches locked A')
    if abs(validate_score(prompt, phones) - reference_seconds) > .02:
        raise ValueError('Reference annotation does not match the reference audio length')
    seconds = validate_score(target, phones)
    if control=='melody':
        for name,meta in [('reference',prompt),('target',target)]:
            values=list(map(float,meta.get('f0','').split()))
            expected=round(sum(map(float,meta['duration'].split()))/.02)
            if len(values)!=expected or any(not math.isfinite(x) or not 0<=x<=2000 for x in values) or not any(x>0 for x in values):
                raise ValueError('Missing, invalid or incomplete '+name+' F0 contour')
    han = lambda text: ''.join(char for char in text if '\u4e00' <= char <= '\u9fff')
    text_tokens=target['text'].split()
    note_types=list(map(int,target['note_type'].split()))
    if len(text_tokens)!=len(note_types):
        raise ValueError('Target text tokens do not match the score')
    for index,kind in enumerate(note_types):
        if kind==3 and text_tokens[index]!=text_tokens[index-1]:
            raise ValueError('Slur text must repeat its preceding syllable label, not introduce new lyrics')
    lyric_text=''.join(text for text,kind in zip(text_tokens,note_types) if kind==2)
    if not han(request['lyrics']) or han(request['lyrics']) != han(lyric_text):
        raise ValueError('Displayed lyrics do not match the target score')
    return seconds


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input-dir',type=Path,default=ROOT/'input',help='Prepared request/prompt/target directory; task runner passes a private snapshot')
    args=parser.parse_args()
    input_dir=args.input_dir.resolve(strict=True)
    started = time.perf_counter()
    output = ROOT / 'output' / (time.strftime('%Y%m%d-%H%M%S') + '-' + uuid.uuid4().hex[:6])
    output.mkdir(parents=True)
    result_file = output / 'result.json'
    atomic_json(result_file, {'complete': False, 'stage': 'preflight', 'auditoryReview': 'pending'})
    try:
        reference, voice = reference_voice()
        request = json.loads((input_dir / 'request.json').read_text(encoding='utf-8'))
        reference=conditioning_reference(request,reference,voice)
        comparison_key=trial_key(request)
        if request['savedVoice']['id'] != voice['id'] or request['savedVoice']['referenceSha256'] != voice['referenceSha256']:
            raise ValueError('Prepared score no longer matches locked A')
        source_manifest = json.loads((ROOT / 'source-manifest.json').read_text(encoding='utf-8'))
        runtime = ROOT / 'runtime' / source_manifest['revision']
        for item in source_manifest['files']:
            file = (runtime / item['path']).resolve(strict=True)
            if not file.is_relative_to(runtime.resolve()) or digest(file) != item['sha256']:
                raise ValueError('Source file changed: ' + item['path'])
        model_manifest = json.loads((ROOT / 'model-manifest.json').read_text(encoding='utf-8'))
        model_file = ROOT / 'models' / 'model.pt'
        if model_file.stat().st_size != model_manifest['size'] or digest(model_file) != model_manifest['sha256']:
            raise ValueError('SVS model failed verification')
        import numpy as np
        import soundfile as sf
        import torch
        import random
        from omegaconf import OmegaConf
        os.environ['HF_HUB_OFFLINE'] = '1'
        os.environ['TRANSFORMERS_OFFLINE'] = '1'
        sys.path.insert(0, str(runtime))
        from soulxsinger.models.soulxsinger import SoulXSinger
        from soulxsinger.utils.data_processor import DataProcessor
        import soulxsinger.utils.data_processor as processor_module
        # Use the existing soundfile WAV reader, avoiding an unrelated codec dependency.
        def read_reference(file, sample_rate):
            samples, rate = sf.read(file, dtype='float32', always_2d=True)
            if rate != sample_rate:
                raise ValueError('Expected the original 24kHz A reference')
            return torch.from_numpy(samples.mean(axis=1)).unsqueeze(0)
        processor_module.load_wav = read_reference
        phone_file = runtime / 'soulxsinger/utils/phoneme/phone_set.json'
        phones = json.loads(phone_file.read_text(encoding='utf-8'))
        prompt = json.loads((input_dir / 'prompt.json').read_text(encoding='utf-8'))[0]
        target = json.loads((input_dir / 'target.json').read_text(encoding='utf-8'))[0]
        expected_seconds = check_prepared_input(request, prompt, target, phones, voice, sf.info(reference).duration)
        inputs = {'request.json': request, 'prompt.json': [prompt], 'target.json': [target]}
        input_hashes = {name: digest(input_dir / name) for name in inputs}
        for name, content in inputs.items():
            atomic_json(output / 'inputs' / name, content)
        torch.manual_seed(42); random.seed(42); np.random.seed(42)
        device = 'cuda' if torch.cuda.is_available() else 'cpu'
        use_fp16=device=='cuda' and request.get('precision','float16')=='float16'
        if device=='cuda' and not use_fp16:
            torch.backends.cuda.matmul.allow_tf32=False
            torch.backends.cudnn.allow_tf32=False
        if device == 'cuda':
            torch.cuda.manual_seed_all(42)
            torch.cuda.reset_peak_memory_stats()
        config = OmegaConf.load(runtime / 'soulxsinger/config/soulxsinger.yaml')
        atomic_json(result_file, {'complete': False, 'stage': 'loading', 'device': device, 'auditoryReview': 'pending'})
        model = SoulXSinger(config).eval()
        checkpoint = torch.load(model_file, map_location='cpu', mmap=True, weights_only=True)
        model.load_state_dict(checkpoint['state_dict'], strict=True, assign=True)
        del checkpoint
        if use_fp16:
            model.half()
            model.mel.float()
        else:
            model.float()
        model.to(device)
        processor = DataProcessor(hop_size=480, sample_rate=24000, phoneset_path=str(phone_file), device=device)
        data = {'prompt': processor.process(prompt, str(reference)), 'target': processor.process(target, None)}
        atomic_json(result_file, {'complete': False, 'stage': 'synthesizing', 'auditoryReview': 'pending'})
        with torch.inference_mode():
            generated = model.infer(data, auto_shift=False, pitch_shift=0, n_steps=request.get('synthesisSteps',32), cfg=3,
                                    control=request.get('control','score'), use_fp16=use_fp16)
        samples = generated.squeeze().float().cpu().numpy()
        if samples.ndim != 1 or not np.isfinite(samples).all() or abs(len(samples)/24000 - expected_seconds) > .1:
            raise ValueError('Invalid synthesized duration or samples')
        peak = float(np.max(np.abs(samples)))
        if peak < 1e-5:
            raise ValueError('Silent synthesis')
        gain = min(1., .95 / peak)
        audio_file = output / 'original-mandarin-clear-singing.wav'
        sf.write(audio_file, samples * gain, 24000, subtype='PCM_16')
        result = {'complete': True, 'audio': str(audio_file), 'audioSha256': digest(audio_file),
            'sourceType': request.get('sourceType','original-lyrics-and-score-direct-SVS-not-voice-conversion'),
            'lyrics': request['lyrics'], 'savedVoice': {'id': voice['id'], 'referenceSha256': voice['referenceSha256']},
            'reference': str(reference), 'durationSeconds': len(samples)/24000, 'sampleRate': 24000,
            'conditioningReferenceSha256':digest(reference),
            'seed': 42, 'steps': request.get('synthesisSteps',32), 'cfg': 3, 'autoShift': False, 'pitchShift': 0, 'control': request.get('control','score'),
            'precision':'float16' if use_fp16 else 'float32',
            'autocastEnabled':use_fp16,'tf32Disabled':device=='cuda' and not use_fp16,
            'sourceRevision': source_manifest['revision'], 'modelRevision': model_manifest['revision'],
            'modelSha256': model_manifest['sha256'],
            'inputHashes': input_hashes, 'inputSnapshot': str(output / 'inputs'),
            **({'experiment': request['experiment']} if 'experiment' in request else {}),
            'alignmentReview': 'estimated-not-manually-verified',
            'referenceDomain': 'speech-reference-singing-transfer-not-yet-validated',
            'peakBeforeGain': peak, 'gain': gain, 'peak': peak*gain, 'rms': float(np.sqrt(np.mean((samples*gain)**2))),
            'device': device, 'processSeconds': round(time.perf_counter()-started, 3),
            'peakAllocatedVRAMGiB': torch.cuda.max_memory_allocated()/2**30 if device == 'cuda' else None,
            'singingReview': 'pending', 'auditoryReview': 'pending', 'qqConnected': False}
        atomic_json(result_file, result)
        status_file = ENGINE / 'singing/diagnostics/status.json'
        status = json.loads(status_file.read_text(encoding='utf-8'))
        register_trial(status,comparison_key,result)
        atomic_json(status_file, status)
        setup_file = ROOT / 'setup-status.json'
        setup = json.loads(setup_file.read_text(encoding='utf-8'))
        atomic_json(setup_file, {**setup, 'stage': 'audition-generated', 'generationVerified': True,
                    'latestResult': str(result_file), 'auditoryReview': 'pending'})
        print(json.dumps(result, ensure_ascii=False), flush=True)
    except BaseException as error:
        atomic_json(result_file, {'complete': False, 'error': str(error), 'auditoryReview': 'pending', 'qqConnected': False})
        raise


if __name__ == '__main__':
    main()
