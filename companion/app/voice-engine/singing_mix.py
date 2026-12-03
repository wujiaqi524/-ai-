"""Mix converted local vocals with their accompaniment; no messages or silent time stretching."""
import argparse
import json
import math
from pathlib import Path

from model_files import atomic_json


def combine(vocals, accompaniment, *, max_offset_samples, headroom=.95):
    import numpy as np
    vocals, accompaniment = np.asarray(vocals), np.asarray(accompaniment)
    if vocals.ndim != 2 or accompaniment.ndim != 2 or vocals.shape[1] not in (1, 2) or accompaniment.shape[1] not in (1, 2):
        raise ValueError('Mixing requires mono or stereo sample arrays')
    if not len(vocals) or not len(accompaniment) or not np.isfinite(vocals).all() or not np.isfinite(accompaniment).all():
        raise ValueError('Mixing requires finite nonempty audio')
    if abs(len(vocals) - len(accompaniment)) > max_offset_samples:
        raise ValueError('Vocal and accompaniment lengths differ too much; refusing automatic stretching')
    channels = max(vocals.shape[1], accompaniment.shape[1])
    length = max(len(vocals), len(accompaniment))
    mixed = np.zeros((length, channels), dtype=np.float32)
    mixed[:len(vocals)] += vocals
    mixed[:len(accompaniment)] += accompaniment
    peak = float(np.max(np.abs(mixed)))
    if peak < 1e-5:
        raise ValueError('Mixed audio is silent')
    gain = min(1., headroom / peak)
    return mixed * gain, {'gain': gain, 'peakBeforeGain': peak, 'peak': peak * gain}


def mix_files(vocal_file, accompaniment_file, output, *, technical_test=False):
    import soundfile as sf
    from scipy.signal import resample_poly
    vocals, vocal_rate = sf.read(vocal_file, dtype='float32', always_2d=True)
    accompaniment, rate = sf.read(accompaniment_file, dtype='float32', always_2d=True)
    if vocal_rate != rate:
        divisor = math.gcd(vocal_rate, rate)
        vocals = resample_poly(vocals, rate // divisor, vocal_rate // divisor, axis=0)
    mixed, stats = combine(vocals, accompaniment, max_offset_samples=max(int(.1 * rate), int(.02 * len(accompaniment))))
    output = Path(output).resolve()
    if output in (Path(vocal_file).resolve(), Path(accompaniment_file).resolve()) or output.exists():
        raise ValueError('Choose a new output file; input audio must be preserved')
    output.parent.mkdir(parents=True, exist_ok=True)
    sf.write(output, mixed, rate, subtype='PCM_16')
    result = {'complete': True, 'audio': str(output), 'sampleRate': rate, 'channels': mixed.shape[1],
              'durationSeconds': len(mixed) / rate, **stats, 'technicalTest': technical_test,
              'auditoryReview': 'pending', 'qqConnected': False}
    atomic_json(output.with_suffix('.json'), result)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--vocals', required=True, type=Path)
    parser.add_argument('--accompaniment', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--technical-test', action='store_true')
    args = parser.parse_args()
    print(json.dumps(mix_files(args.vocals, args.accompaniment, args.output, technical_test=args.technical_test), ensure_ascii=False))
