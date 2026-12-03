"""Suggest repeated, energetic local-audio excerpts. Suggestions are not verified choruses."""
import argparse
import hashlib
import json
import math
from pathlib import Path

from model_files import atomic_json


def suggest_sections(chroma, rms, *, frame_seconds=.5, seconds=20., limit=3):
    import numpy as np
    chroma, rms = np.asarray(chroma, dtype=float), np.asarray(rms, dtype=float)
    if (chroma.ndim != 2 or chroma.shape[0] != 12 or rms.ndim != 1 or chroma.shape[1] != len(rms)
            or not np.isfinite(chroma).all() or not np.isfinite(rms).all() or np.any(rms < 0)
            or not math.isfinite(frame_seconds) or frame_seconds <= 0
            or not math.isfinite(seconds) or not 4 <= seconds <= 30 or not 1 <= limit <= 5):
        raise ValueError('Use finite chroma/RMS frames and a 4-30 second excerpt')
    window = math.ceil(seconds / frame_seconds)
    if window < 2 or len(rms) < 2 * window + 2 or float(np.max(rms, initial=0)) < 1e-5:
        return []
    norms = np.linalg.norm(chroma, axis=0)
    features = chroma / np.maximum(norms, 1e-9)
    energy_scale = float(np.quantile(rms, .9))
    options = []
    for start in range(len(rms) - window + 1):
        segment = features[:, start:start + window]
        # A loud held note or silence provides no evidence of a chorus melody.
        variation = float(np.mean(np.linalg.norm(np.diff(segment, axis=1), axis=0)))
        active = rms[start:start + window] > max(1e-5, energy_scale * .1)
        if variation < .04 or active.mean() < .8:
            continue
        similarity, match = 0., None
        for other in range(len(rms) - window + 1):
            if abs(other - start) < window + 2:
                continue
            other_active = rms[other:other + window] > max(1e-5, energy_scale * .1)
            if other_active.mean() < .8:
                continue
            score = float(np.mean(np.sum(segment * features[:, other:other + window], axis=0)))
            if score > similarity:
                similarity, match = score, other
        if match is None or similarity < .82:
            continue
        energy = float(np.mean(rms[start:start + window]))
        ranking = .85 * similarity + .15 * min(1., energy / max(energy_scale, 1e-9))
        options.append({'startSeconds': round(start * frame_seconds, 3), 'durationSeconds': float(seconds),
                        'repeatedAtSeconds': round(match * frame_seconds, 3), 'repetitionSimilarity': round(similarity, 4),
                        'relativeEnergy': round(energy / max(energy_scale, 1e-9), 4), 'rankingScore': ranking,
                        'section': 'chorus-candidate', 'chorusVerified': False})
    options.sort(key=lambda item: (-item['rankingScore'], item['startSeconds']))
    selected = []
    for candidate in options:
        if all(abs(candidate['startSeconds'] - previous['startSeconds']) >= seconds for previous in selected):
            candidate.pop('rankingScore')
            selected.append(candidate)
            if len(selected) == limit:
                break
    return selected


def analyze(source, *, seconds=20.):
    import librosa
    import numpy as np
    import soundfile as sf
    if not math.isfinite(seconds) or not 4 <= seconds <= 30:
        raise ValueError('Use a 4-30 second candidate excerpt')
    source = Path(source).resolve(strict=True)
    info = sf.info(source)
    if not 8 <= info.duration <= 600 or info.channels not in (1, 2):
        raise ValueError('Analyze an 8-600 second mono or stereo source')
    audio, rate = librosa.load(source, sr=11025, mono=True)
    if not np.isfinite(audio).all():
        raise ValueError('Invalid source samples')
    hop = 512
    chroma = librosa.feature.chroma_stft(y=audio, sr=rate, n_fft=2048, hop_length=hop, tuning=0.)
    rms = librosa.feature.rms(y=audio, frame_length=2048, hop_length=hop)[0]
    count = math.floor(info.duration / .5)
    frame_times = np.arange(chroma.shape[1]) * hop / rate
    pooled_chroma = np.zeros((12, count)); pooled_rms = np.zeros(count)
    for index in range(count):
        mask = (frame_times >= index * .5) & (frame_times < (index + 1) * .5)
        if mask.any():
            pooled_chroma[:, index] = chroma[:, mask].mean(axis=1)
            pooled_rms[index] = rms[mask].mean()
    with source.open('rb') as stream:
        source_hash = hashlib.file_digest(stream, 'sha256').hexdigest()
    candidates = suggest_sections(pooled_chroma, pooled_rms, seconds=seconds)
    return {'source': str(source), 'sourceSha256': source_hash, 'sourceDurationSeconds': info.duration,
            'method': 'chroma-repetition-and-energy-v1', 'status': 'candidates' if candidates else 'no-reliable-candidate',
            'candidates': candidates, 'chorusVerified': False, 'singingGenerated': False,
            'note': 'Repetition can also indicate a verse or instrumental passage. Scores are not calibrated probabilities.'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', required=True, type=Path)
    parser.add_argument('--seconds', type=float, default=20.)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    result = analyze(args.source, seconds=args.seconds)
    if args.output.resolve() == args.source.resolve():
        parser.error('Report must not overwrite source audio')
    atomic_json(args.output, result)
    print(json.dumps(result, ensure_ascii=False), flush=True)
