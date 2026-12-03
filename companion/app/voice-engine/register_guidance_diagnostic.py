"""Register and validate one local CFG-only audition; never approve or send it."""
import json
import argparse
from pathlib import Path

import numpy as np
import soundfile as sf

from model_files import atomic_json
from singing_diagnostic import check_guidance_comparison
from singing_task import digest

ROOT = Path(__file__).resolve().parent / 'singing'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--result', type=Path, required=True)
    args = parser.parse_args()
    status_file = ROOT / 'diagnostics' / 'status.json'
    status = json.loads(status_file.read_text(encoding='utf-8'))
    baseline = status['result']['conversion']
    result_file = args.result.resolve(strict=True)
    if not result_file.is_relative_to((ROOT / 'output').resolve()):
        raise ValueError('Result outside output directory')
    candidate = json.loads(result_file.read_text(encoding='utf-8'))
    check_guidance_comparison(baseline, candidate)
    source = Path(candidate['source'])
    # Ensure the separated source used for the old conversion has not been replaced.
    separation = json.loads((source.parent / 'separation.json').read_text(encoding='utf-8'))
    if separation != status['result']['separation']:
        raise ValueError('Separation record changed')
    audio_file = Path(candidate['audio']).resolve(strict=True)
    if not audio_file.is_relative_to((ROOT / 'output').resolve()):
        raise ValueError('Candidate outside output directory')
    audio, rate = sf.read(audio_file, dtype='float32', always_2d=True)
    if not np.isfinite(audio).all() or np.max(np.abs(audio)) < 1e-5 or np.max(np.abs(audio)) >= 1:
        raise ValueError('Invalid or clipped audio')
    if abs(len(audio) / rate - baseline['durationSeconds']) > .1:
        raise ValueError('Unexpected duration difference')
    status['guidanceComparison'] = {'hypothesis': '降低联合条件引导可能减少过强条件造成的怪异感；并非专用音色控制，需试听验证',
        'changedParameter': 'inferenceCfgRate', 'baselineValue': .7, 'candidateValue': .3,
        'result': candidate, 'audioSha256': digest(audio_file), 'sourceSha256': digest(source),
        'fileChecksPassed': True, 'auditoryReview': 'pending'}
    feedback = '不需要伴奏；3声音有点怪怪的；咬字不需要跟原唱一样；音色不要变'
    status['userFeedback']['basis'] = feedback
    status['userFeedback']['nextFocus'] = 'A音色稳定与换声自然度；只听干声'
    status['result']['conversion']['userFeedback'] = '3声音有点怪怪的'
    atomic_json(status_file, status)
    preferences_file = ROOT / 'audition-preferences.json'
    preferences = json.loads(preferences_file.read_text(encoding='utf-8'))
    preferences['latestFeedback'] = feedback
    atomic_json(preferences_file, preferences)
    print(json.dumps({'registered': True, 'seconds': len(audio) / rate, 'clippedSamples': 0}))


if __name__ == '__main__':
    main()
