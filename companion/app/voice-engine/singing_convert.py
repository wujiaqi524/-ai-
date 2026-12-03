"""Local Seed-VC conversion audition using the single locked A reference."""
import argparse
import hashlib
import json
import math
import random
from pathlib import Path
import time
from types import SimpleNamespace
from unittest.mock import patch
import uuid

from model_files import atomic_json
from preview import audio_stats
from singing_runtime import ROOT, load_local_models


def reference_voice():
    app = ROOT.parent.parent
    profile = json.loads((app / 'voice-profile.json').read_text(encoding='utf-8'))
    if profile.get('mode') != 'single' or profile.get('switchingEnabled') is not False:
        raise ValueError('Conversion requires the locked single voice')
    reference = (app / profile['voice']['referenceAudio']).resolve()
    if not reference.is_relative_to(app.resolve()) or not reference.is_file():
        raise ValueError('Reference file missing or outside application')
    with reference.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    if digest != profile['voice'].get('referenceSha256'):
        raise ValueError('Reference audio changed since review')
    return reference, profile['voice']


def conversion_reference(approved_chat=False):
    reference,voice=reference_voice()
    if not approved_chat:
        return reference,voice
    from soulx_audition import ENGINE,conditioning_reference,digest
    state=json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    baseline=state['scoreChatReferenceComparison']['result']
    if baseline['savedVoice']!={'id':voice['id'],'referenceSha256':voice['referenceSha256']}:
        raise ValueError('Approved chat trial no longer matches saved A')
    request_file=Path(baseline['inputSnapshot'])/'request.json'
    if digest(request_file)!=baseline['inputHashes']['request.json']:
        raise ValueError('Approved chat provenance changed')
    request=json.loads(request_file.read_text(encoding='utf-8'))
    chosen=conditioning_reference(request,reference,voice)
    if digest(chosen)!=baseline['conditioningReferenceSha256']:
        raise ValueError('Approved chat exemplar changed')
    return chosen,voice


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', required=True, type=Path)
    parser.add_argument('--technical-test', action='store_true', help='Speech input used only to test the conversion pipeline')
    parser.add_argument('--steps', type=int, default=30)
    parser.add_argument('--semitones', type=int, default=0, help='Explicit vocal pitch shift for range comparisons; accompaniment must match before mixing')
    parser.add_argument('--seed', type=int, default=42, help='Fixed inference seed for controlled comparisons')
    parser.add_argument('--cfg', type=float, default=.7, help='Joint conditioning guidance, 0-1; not a dedicated timbre control')
    parser.add_argument('--approved-chat-reference',action='store_true',help='Use the previously approved same-A conversational exemplar for an isolated audition')
    args = parser.parse_args()
    if not 10 <= args.steps <= 50:
        parser.error('Use 10-50 diffusion steps')
    if not -12 <= args.semitones <= 12:
        parser.error('Use a pitch shift between -12 and 12 semitones')
    if not 0 <= args.seed <= 2**32 - 1:
        parser.error('Use a seed between 0 and 4294967295')
    if not math.isfinite(args.cfg) or not 0 <= args.cfg <= 1:
        parser.error('Use a finite CFG between 0 and 1')
    source = args.source.resolve(strict=True)
    if source.suffix.lower() != '.wav':
        parser.error('First conversion auditions use a WAV source')
    import soundfile as sf
    info = sf.info(source)
    if not 1 <= info.duration <= 30:
        parser.error('Use a 1-30 second local source for the first audition')
    reference, voice = conversion_reference(args.approved_chat_reference)
    from soulx_audition import digest
    source_sha=digest(source);reference_sha=digest(reference)
    output = ROOT / 'output' / ('technical-' if args.technical_test else 'audition-')
    output = output.with_name(output.name + time.strftime('%Y%m%d-%H%M%S') + '-' + uuid.uuid4().hex[:6])
    output.mkdir(parents=True)
    result_file = output / 'result.json'
    started = time.perf_counter()
    atomic_json(result_file, {'complete': False, 'stage': 'loading', 'technicalTest': args.technical_test,
                'singingReview': 'pending', 'qqConnected': False})
    try:
        loaded = load_local_models(audit_file=output/'model-load-audit.json')
        import inference
        params = SimpleNamespace(source=str(source), target=str(reference), output=str(output),
                                 f0_condition=True, auto_f0_adjust=False, semi_tone_shift=args.semitones, fp16=True,
                                 diffusion_steps=args.steps, length_adjust=1.0, inference_cfg_rate=args.cfg)
        import numpy as np
        import torch
        random.seed(args.seed)
        np.random.seed(args.seed)
        torch.manual_seed(args.seed)
        if torch.cuda.is_available():
            torch.cuda.manual_seed_all(args.seed)
        with patch.object(inference, 'load_models', return_value=loaded):
            inference.main(params)
        files = list(output.glob('*.wav'))
        if len(files) != 1:
            raise RuntimeError('Expected exactly one conversion output')
        samples, rate = sf.read(files[0], dtype='float32')
        stats = audio_stats(samples, rate)
        if digest(source)!=source_sha or digest(reference)!=reference_sha:
            raise RuntimeError('Source or reference changed during conversion')
        if not .8 * info.duration <= len(samples) / rate <= 1.2 * info.duration:
            raise RuntimeError('Conversion output length differs substantially from source')
        result = {'complete': True, 'audio': str(files[0]), 'source': str(source), 'sourceSeconds': info.duration,
                  'audioSha256':digest(files[0]),'sourceSha256':source_sha,'reference':str(reference),
                  'conditioningReferenceSha256':reference_sha,
                  'referenceMode':'approved-same-A-chat'if args.approved_chat_reference else'production-saved-A',
                  'savedVoice': {'id': voice['id'], 'referenceSha256': voice['referenceSha256']},
                  'technicalTest': args.technical_test, 'steps': args.steps, 'semitones': args.semitones,
                  'inferenceCfgRate': args.cfg, 'autoF0Adjust': False, 'lengthAdjust': 1.0,
                  'seed': args.seed, **stats,
                  'processSeconds': round(time.perf_counter() - started, 3),
                  'singingGenerated': not args.technical_test, 'singingReview': 'pending', 'qqConnected': False}
        atomic_json(result_file, result)
        print(json.dumps(result, ensure_ascii=False), flush=True)
    except Exception as error:
        atomic_json(result_file, {'complete': False, 'detail': str(error), 'technicalTest': args.technical_test,
                    'singingReview': 'pending', 'qqConnected': False})
        raise


if __name__ == '__main__':
    main()
