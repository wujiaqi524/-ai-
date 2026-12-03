"""Separate short local WAV into vocals and accompaniment; no online song acquisition."""
import argparse
import hashlib
from fractions import Fraction
import json
from pathlib import Path
import time
import uuid

from model_files import atomic_json
from separation_setup import ROOT, NAME, SIZE


def separate(source, *, technical_test=False):
    import numpy as np
    import soundfile as sf
    import torch
    import torchaudio
    from demucs.apply import apply_model
    from demucs.htdemucs import HTDemucs
    from demucs.states import load_model
    started = time.perf_counter()
    checkpoint = ROOT / 'models' / 'demucs' / NAME
    manifest = json.loads((checkpoint.parent / 'manifest.json').read_text(encoding='utf-8'))
    if checkpoint.stat().st_size != SIZE or hashlib.sha256(checkpoint.read_bytes()).hexdigest() != manifest['sha256']:
        raise RuntimeError('Demucs checkpoint changed; run separation_setup.py')
    source = Path(source).resolve(strict=True)
    if source.suffix.lower() != '.wav':
        raise ValueError('Use a local WAV for first separation auditions')
    samples, rate = sf.read(source, dtype='float32', always_2d=True)
    if not 1 <= len(samples) / rate <= 30 or samples.shape[1] not in (1, 2) or not np.isfinite(samples).all():
        raise ValueError('Use a finite mono/stereo WAV, 1-30 seconds')
    if float(np.max(np.abs(samples))) < 1e-5:
        raise ValueError('Source is silent')
    # Only permit the known model class while loading the publisher-verified package.
    with torch.serialization.safe_globals([HTDemucs, Fraction, np.dtype,
            (np._core.multiarray.scalar, 'numpy.core.multiarray.scalar'),
            type(np.dtype('float64')), type(np.dtype('float32'))]):
        package = torch.load(checkpoint, map_location='cpu', weights_only=True)
    if package.get('klass') is not HTDemucs:
        raise RuntimeError('Unexpected Demucs checkpoint class')
    model = load_model(package, strict=True).eval()
    waveform = torch.from_numpy(samples.T.copy())
    if waveform.shape[0] == 1:
        waveform = waveform.repeat(2, 1)
    waveform = torchaudio.functional.resample(waveform, rate, model.samplerate)
    reference = waveform.mean(0)
    mean, std = reference.mean(), reference.std()
    if std < 1e-6:
        raise ValueError('Source variance is too small')
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    with torch.inference_mode():
        estimates = apply_model(model, ((waveform - mean) / std)[None], device=device,
                                shifts=0, split=True, segment=5, overlap=.25, progress=False)[0].cpu()
    estimates = estimates * std + mean
    vocal_index = model.sources.index('vocals')
    vocals = estimates[vocal_index]
    accompaniment = estimates[[index for index in range(len(model.sources)) if index != vocal_index]].sum(0)
    peak = max(float(vocals.abs().max()), float(accompaniment.abs().max()))
    gain = min(1., .95 / max(peak, 1e-9))
    output = ROOT / 'output' / ('separation-' + time.strftime('%Y%m%d-%H%M%S') + '-' + uuid.uuid4().hex[:6])
    output.mkdir(parents=True)
    sf.write(output / 'vocals.wav', (vocals * gain).T.numpy(), model.samplerate, subtype='FLOAT')
    sf.write(output / 'accompaniment.wav', (accompaniment * gain).T.numpy(), model.samplerate, subtype='FLOAT')
    result = {'complete': True, 'source': str(source), 'vocals': str(output / 'vocals.wav'),
              'accompaniment': str(output / 'accompaniment.wav'), 'durationSeconds': waveform.shape[-1] / model.samplerate,
              'sampleRate': model.samplerate, 'channels': 2, 'model': 'htdemucs', 'checkpointSha256': manifest['sha256'],
              'gain': gain, 'technicalTest': technical_test, 'processSeconds': round(time.perf_counter() - started, 3),
              'auditoryReview': 'pending', 'singingGenerated': False, 'qqConnected': False}
    atomic_json(output / 'separation.json', result)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, required=True)
    parser.add_argument('--technical-test', action='store_true')
    args = parser.parse_args()
    print(json.dumps(separate(args.source, technical_test=args.technical_test), ensure_ascii=False), flush=True)
