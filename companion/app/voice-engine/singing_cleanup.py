"""One local dereverberation audition. No timbre conversion, review approval or sending."""
import json
import argparse
import logging
from pathlib import Path
import time
import uuid

from model_files import atomic_json
from singing_cleanup_setup import ROOT, FILES, MODEL, CONFIG, sha256


def validate_audio(audio, rate, source_seconds):
    import numpy as np
    if audio.ndim != 2 or audio.shape[1] not in (1, 2) or not len(audio) or not np.isfinite(audio).all():
        raise ValueError('Invalid cleanup audio')
    if abs(len(audio) / rate - source_seconds) > .1:
        raise ValueError('Cleanup duration changed')
    peak = float(np.max(np.abs(audio)))
    if not 1e-5 < peak < 1:
        raise ValueError('Silent or clipped cleanup audio')
    return {'durationSeconds': len(audio) / rate, 'sampleRate': rate, 'channels': audio.shape[1],
            'peak': peak, 'rms': float(np.sqrt(np.mean(audio ** 2))), 'clippedSamples': 0}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--register-conversion', type=Path)
    args = parser.parse_args()
    if args.register_conversion:
        from singing_diagnostic import check_cleanup_comparison, check_cleanup_conversion
        path = args.register_conversion.resolve(strict=True)
        if not path.is_relative_to((ROOT / 'output').resolve()):
            raise ValueError('Conversion record outside singing output')
        candidate = json.loads(path.read_text(encoding='utf-8'))
        status_file = ROOT / 'diagnostics' / 'status.json'
        status = json.loads(status_file.read_text(encoding='utf-8'))
        comparison = status['cleanupComparison']
        cleaned = comparison['result']
        check_cleanup_comparison(status['result']['separation']['vocals'], cleaned)
        baseline = status.get('guidanceComparison', {}).get('result', status['result']['conversion'])
        check_cleanup_conversion(baseline, candidate, cleaned)
        audio_file = Path(candidate['audio']).resolve(strict=True)
        if not audio_file.is_relative_to((ROOT / 'output').resolve()):
            raise ValueError('Conversion audio outside singing output')
        import soundfile as sf
        audio, rate = sf.read(audio_file, dtype='float32', always_2d=True)
        validate_audio(audio, rate, cleaned['durationSeconds'])
        comparison['conversion'] = candidate
        comparison['conversionAudioSha256'] = sha256(audio_file)
        comparison['purpose'] = 'input-cleanup-and-matched-conversion-diagnostic-only'
        atomic_json(status_file, status)
        print(json.dumps({'registered': True, 'singingReview': 'pending'}))
        return
    import numpy as np
    import soundfile as sf
    import torch
    import yaml
    from audio_separator.separator.architectures.mdxc_separator import MDXCSeparator
    status = json.loads((ROOT / 'diagnostics' / 'status.json').read_text(encoding='utf-8'))
    source = Path(status['result']['separation']['vocals']).resolve(strict=True)
    info = sf.info(source)
    if not 1 <= info.duration <= 30:
        raise ValueError('Cleanup accepts only short 1-30 second auditions')
    directory = ROOT / 'models' / 'vocal-cleanup'
    for name, size, checksum in FILES:
        file = directory / name
        if file.stat().st_size != size or sha256(file) != checksum:
            raise ValueError('Cleanup model/config failed verification')
    class ConfigLoader(yaml.SafeLoader):
        pass
    ConfigLoader.add_constructor('tag:yaml.org,2002:python/tuple', lambda loader, node: tuple(loader.construct_sequence(node)))
    config = yaml.load((directory / CONFIG).read_text(encoding='utf-8'), Loader=ConfigLoader)
    output = ROOT / 'output' / ('cleanup-' + time.strftime('%Y%m%d-%H%M%S') + '-' + uuid.uuid4().hex[:6])
    output.mkdir(parents=True)
    result_file = output / 'result.json'
    atomic_json(result_file, {'complete': False, 'stage': 'loading', 'auditoryReview': 'pending'})
    started = time.perf_counter()
    try:
        logger = logging.getLogger('vocal-cleanup')
        logging.basicConfig(level=logging.INFO)
        device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
        common = {'logger': logger, 'log_level': logging.INFO, 'torch_device': device,
            'torch_device_cpu': torch.device('cpu'), 'torch_device_mps': None,
            'onnx_execution_provider': ['CPUExecutionProvider'], 'model_name': MODEL.removesuffix('.ckpt'),
            'model_path': str(directory / MODEL), 'model_data': config, 'output_format': 'WAV',
            'output_dir': str(output), 'normalization_threshold': .95, 'amplification_threshold': 0.,
            'output_single_stem': 'noreverb', 'invert_using_spec': False, 'sample_rate': 44100,
            'use_soundfile': True, 'use_autocast': True, 'use_native_fp16': False, 'use_torch_compile': False}
        arch = {'segment_size': 512, 'override_model_segment_size': True, 'batch_size': 1, 'overlap': 2, 'pitch_shift': 0}
        separator = MDXCSeparator(common_config=common, arch_config=arch)
        files = separator.separate(str(source), custom_output_names={'noreverb': 'cleaned-vocals'})
        if len(files) != 1:
            raise ValueError('Expected one dry vocal output')
        audio_file = Path(files[0])
        if not audio_file.is_absolute():
            audio_file = output / audio_file
        audio_file = audio_file.resolve(strict=True)
        if not audio_file.is_relative_to(output.resolve()):
            raise ValueError('Cleanup output outside task directory')
        audio, rate = sf.read(audio_file, dtype='float32', always_2d=True)
        stats = validate_audio(audio, rate, info.duration)
        result = {'complete': True, 'audio': str(audio_file), 'audioSha256': sha256(audio_file),
            'source': str(source), 'sourceSha256': sha256(source), 'model': MODEL,
            'modelSha256': FILES[0][2], 'configSha256': FILES[1][2], 'runner': 'audio-separator==0.48.0',
            'inference': arch, 'device': str(device), 'processSeconds': round(time.perf_counter() - started, 3),
            **stats, 'operation': 'less-aggressive-dereverberation-not-dedicated-lead-separation',
            'auditoryReview': 'pending', 'singingReview': 'pending', 'qqConnected': False}
        atomic_json(result_file, result)
        # Keep the source and conversion reviews intact; this is an independent input comparison.
        status = json.loads((ROOT / 'diagnostics' / 'status.json').read_text(encoding='utf-8'))
        if Path(status['result']['separation']['vocals']).resolve() != source or sha256(source) != result['sourceSha256']:
            raise ValueError('Active source changed during cleanup')
        status['cleanupComparison'] = {'result': result, 'auditoryReview': 'pending',
            'purpose': 'check-input-cleanup-before-any-new-conversion'}
        atomic_json(ROOT / 'diagnostics' / 'status.json', status)
        print(json.dumps(result, ensure_ascii=False), flush=True)
    except BaseException as error:
        atomic_json(result_file, {'complete': False, 'error': str(error), 'auditoryReview': 'pending', 'qqConnected': False})
        raise


if __name__ == '__main__':
    main()
