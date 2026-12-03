"""Read-only continuity measurements; these cannot certify natural singing."""
import argparse
import json
from pathlib import Path

from model_files import atomic_json
from soulx_audition import digest


def frame_energy(audio, rate):
    import numpy as np
    width = round(rate * .01)
    frames = audio[:len(audio) // width * width].reshape(-1, width, audio.shape[1])
    mono = frames.mean(axis=2)
    return np.sqrt(np.mean(mono ** 2, axis=1)), np.sqrt(np.mean(frames ** 2, axis=(1, 2)))


def attenuation_segments(reference, candidate):
    import numpy as np
    size = min(len(reference), len(candidate))
    reference, candidate = reference[:size], candidate[:size]
    active = reference > reference.max() * .15
    if not active.any():
        raise ValueError('No active reference frames')
    ratio = 20 * np.log10(np.maximum(candidate, 1e-9) / np.maximum(reference, 1e-9))
    ratio -= np.median(ratio[active])
    # A heuristic to find new gaps, not a perceptual stutter detector.
    edges = np.diff(np.r_[False, active & (ratio < -12), False].astype(int))
    segments = [dict(startSeconds=round(a * .01, 2), endSeconds=round(b * .01, 2),
                     minimumRelativeDb=round(float(ratio[a:b].min()), 2))
                for a, b in zip(np.where(edges == 1)[0], np.where(edges == -1)[0]) if b - a >= 2]
    return {'attenuationSegments': segments,
            'activeRelativeDbPercentiles1_10_50_90_99': np.percentile(ratio[active], [1, 10, 50, 90, 99]).tolist()}


def audit(status, folder):
    import librosa
    import numpy as np
    import soundfile as sf
    stages = [('7E', status['source'], status['sourceSha256']),
              ('8B-raw', status['rawAudio'], status['rawAudioSha256']),
              ('8B-separated', status['separation']['vocals'], None),
              ('8B-final', status['audio'], status['audioSha256'])]
    results, curves, signals = [], {}, {}
    reference_length = sf.info(status['source']).frames
    for label, path, expected in stages:
        before = digest(path)
        if expected and before != expected:
            raise ValueError(f'{label} input hash changed')
        audio, rate = sf.read(path, always_2d=True, dtype='float32')
        if not np.isfinite(audio).all():
            raise ValueError(f'{label} has nonfinite samples')
        mono, stereo = frame_energy(audio, rate)
        active = stereo > stereo.max() * .05
        loss = 20 * np.log10(np.maximum(mono, 1e-9) / np.maximum(stereo, 1e-9))
        resampled = librosa.resample(audio.T, orig_sr=rate, target_sr=24000, axis=-1).T[:reference_length]
        curves[label] = frame_energy(resampled, 24000)[0]
        signals[label] = resampled.mean(axis=1)
        if before != digest(path):
            raise ValueError(f'{label} changed during audit')
        results.append({'label': label, 'path': str(path), 'sha256': before, 'seconds': len(audio) / rate,
                        'sampleRate': rate, 'channels': audio.shape[1],
                        'silent10msFrames': int((mono < 1e-7).sum()),
                        'monoFoldDownLossDbMinimumAndMedian': np.percentile(loss[active], [0, 50]).tolist()})
    for row in results:
        row.update(attenuation_segments(curves['7E'], curves[row['label']]))
    pairs = {}
    for a, b in [('8B-raw', '8B-separated'), ('8B-separated', '8B-final')]:
        pairs[a + ' -> ' + b] = float(np.corrcoef(signals[a], signals[b])[0, 1])
    gaps_found = any(row['attenuationSegments'] for row in results)
    report = {'label': status['label'], 'userFeedback': status['userFeedback'], 'stages': results,
              'waveformCorrelation': pairs, 'thresholdsAreHeuristics': True,
              'comparisonSeconds': reference_length / 24000,
              'thresholds': {'frameSeconds': .01, 'activeReferencePeakFraction': .15,
                             'relativeAttenuationDb': -12, 'minimumGapSeconds': .02},
              'noAudioWrittenOrModified': True, 'naturalnessPassed': False,
              'conclusion': ('New energy attenuation segments found; inspect the recorded times.' if gaps_found else
                             'No new energy gaps meeting these thresholds; audible stutter remains unresolved.') +
                            ' These checks cannot localize timbre or articulation instability.'}
    atomic_json(folder / 'continuity-audit.json', report)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--job', type=Path, required=True)
    args = parser.parse_args()
    folder = args.job.resolve(strict=True)
    status = json.loads((folder / 'status.json').read_text(encoding='utf-8'))
    report = audit(status, folder)
    print(json.dumps(report, ensure_ascii=True))


if __name__ == '__main__':
    main()
