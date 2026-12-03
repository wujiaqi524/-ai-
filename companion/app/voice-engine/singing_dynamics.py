"""A reversible phrase-dynamics audition, without pitch, timing or breath effects."""
import json
import time
import uuid
from pathlib import Path

from model_files import atomic_json
from soulx_audition import ROOT, ENGINE, digest


def shape_phrases(samples, rate, score):
    import numpy as np
    if samples.ndim != 1 or not len(samples) or not np.isfinite(samples).all():
        raise ValueError('Expected finite nonempty mono audio')
    phones = score['phoneme'].split()
    durations = list(map(float, score['duration'].split()))
    if len(phones) != len(durations) or any(not np.isfinite(x) or x <= 0 for x in durations):
        raise ValueError('Invalid phrase timing')
    if abs(sum(durations) - len(samples)/rate) > .02:
        raise ValueError('Score and audio duration mismatch')
    spans, elapsed, start = [], 0., None
    for phone, duration in zip(phones, durations):
        if phone == '<SP>':
            if start is not None:
                spans.append((start, elapsed)); start = None
        elif start is None:
            start = elapsed
        elapsed += duration
    if start is not None:
        spans.append((start, elapsed))
    # Keep a shallow continuous envelope over rests to avoid gates and clicks.
    # Each phrase grows gently toward its focus, then releases at the end.
    times, dbs = [0.], [-1.4]
    for start, end in spans:
        length = end-start
        times.extend([start, start+length*.18, start+length*.58, start+length*.80, end])
        dbs.extend([-1.4, -.45, .75, .15, -1.8])
    times.append(len(samples)/rate); dbs.append(-1.8)
    positions = np.arange(len(samples))/rate
    index = np.clip(np.searchsorted(times, positions, side='right')-1, 0, len(times)-2)
    knots = np.asarray(times)
    alpha = np.clip((positions-knots[index])/np.maximum(knots[index+1]-knots[index], 1e-9), 0, 1)
    smooth = alpha*alpha*(3-2*alpha)
    levels = np.asarray(dbs)
    envelope = 10**((levels[index]+smooth*(levels[index+1]-levels[index]))/20)
    shaped = samples*envelope
    # Match average energy so louder playback does not masquerade as improvement.
    rms = float(np.sqrt(np.mean(samples.astype('float64')**2)))
    shaped_rms = float(np.sqrt(np.mean(shaped**2)))
    if rms < 1e-6 or shaped_rms < 1e-6:
        raise ValueError('Silent source')
    gain = rms/shaped_rms
    gain = min(gain, .95/max(float(np.max(np.abs(shaped))), 1e-9))
    return (shaped*gain).astype('float32'), {'phraseSpansSeconds': spans, 'relativeEnvelopeDb': [-1.8, .75],
        'rmsMatchGain': gain, 'sourceRms': rms, 'outputRms': shaped_rms*gain}


def main():
    import numpy as np
    import soundfile as sf
    status_file = ENGINE/'singing/diagnostics/status.json'
    status = json.loads(status_file.read_text(encoding='utf-8'))
    baseline = status['scoreExpressionComparison']['result']
    if digest(baseline['audio']) != baseline['audioSha256']:
        raise ValueError('6B audio changed')
    score_file = Path(baseline['inputSnapshot'])/'target.json'
    if digest(score_file) != baseline['inputHashes']['target.json']:
        raise ValueError('6B score changed')
    score = json.loads(score_file.read_text(encoding='utf-8'))[0]
    audio, rate = sf.read(baseline['audio'], dtype='float32')
    shaped, stats = shape_phrases(audio, rate, score)
    output = ROOT/'output'/('dynamics-'+time.strftime('%Y%m%d-%H%M%S')+'-'+uuid.uuid4().hex[:6])
    output.mkdir(parents=True)
    file = output/'6C-phrase-dynamics.wav'
    sf.write(file, shaped, rate, subtype='PCM_16')
    result = {'complete': True, 'audio': str(file), 'audioSha256': digest(file),
        'source': baseline['audio'], 'sourceSha256': baseline['audioSha256'],
        'savedVoice': baseline['savedVoice'], 'lyrics': baseline['lyrics'],
        'durationSeconds': len(shaped)/rate, 'sampleRate': rate, 'channels': 1,
        'operation': 'postprocess-smooth-phrase-amplitude-envelope-only',
        'pitchChanged': False, 'timingChanged': False, 'breathAdded': False,
        'peak': float(np.max(np.abs(shaped))), **stats,
        'singingReview': 'pending', 'auditoryReview': 'pending', 'qqConnected': False}
    atomic_json(output/'result.json', result)
    status['phraseDynamicsComparison'] = {'result': result, 'auditoryReview': 'pending',
        'hypothesis': 'Gentle phrase-level dynamics may reduce flat delivery; not a replacement for natural singing articulation'}
    atomic_json(status_file, status)
    print(json.dumps({'complete': True, 'audio':str(file), 'seconds':result['durationSeconds']}))


if __name__ == '__main__':
    main()
