"""Offline singing environment checks; no model downloads, inference or messages."""
import hashlib
import importlib
import importlib.metadata
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent / 'singing'


def check():
    sources = json.loads((ROOT / 'sources.json').read_text(encoding='utf-8'))
    runtime = ROOT / 'runtime' / ('seed-vc-' + sources['revision'])
    if not runtime.resolve().is_relative_to((ROOT / 'runtime').resolve()):
        raise ValueError('Invalid source installation path')
    sys.path.insert(0, str(runtime))
    modules = {}
    for name in ('inference', 'modules.flow_matching', 'modules.length_regulator',
                 'modules.rmvpe', 'modules.campplus.DTDNN', 'modules.bigvgan.bigvgan'):
        try:
            importlib.import_module(name)
            modules[name] = {'ok': True}
        except Exception as error:
            modules[name] = {'ok': False, 'error': str(error), 'type': type(error).__name__}
    packages = {}
    for name in ('torch', 'torchaudio', 'transformers', 'munch', 'descript-audio-codec', 'matplotlib'):
        try:
            distribution = importlib.metadata.distribution(name)
            packages[name] = {'version': distribution.version, 'location': str(distribution.locate_file(''))}
        except importlib.metadata.PackageNotFoundError:
            packages[name] = {'missing': True}
    dependency_conflicts = []
    try:
        protobuf = importlib.metadata.version('protobuf')
        onnx_requirements = importlib.metadata.requires('onnxruntime') or []
        if int(protobuf.split('.')[0]) < 4 and any('protobuf>=4' in requirement.replace(' ', '') for requirement in onnx_requirements):
            dependency_conflicts.append('Inherited onnxruntime requires newer protobuf; singing audiotools requires protobuf<3.20. ONNX runtime is not part of the checked Seed-VC PyTorch path.')
    except importlib.metadata.PackageNotFoundError:
        pass
    profile = json.loads((ROOT.parent.parent / 'voice-profile.json').read_text(encoding='utf-8'))
    reference = ROOT.parent.parent / profile['voice']['referenceAudio']
    reference_valid = (reference.resolve().is_relative_to(ROOT.parent.parent.resolve()) and reference.is_file()
                       and hashlib.sha256(reference.read_bytes()).hexdigest() == profile['voice'].get('referenceSha256'))
    return {'dependenciesReady': all(result['ok'] for result in modules.values()), 'modules': modules,
            'packages': packages, 'dependencyConflicts': dependency_conflicts, 'referenceAudioVerified': reference_valid,
            'voiceId': profile['voice']['id'], 'singingApproved': profile['reviews']['singing']['status'] == 'approved',
            'modelReady': False, 'inferenceVerified': False, 'sourceAudioVerified': False,
            'note': 'Import checks do not load model weights or prove singing quality.', 'qqConnected': False}


if __name__ == '__main__':
    from model_files import atomic_json
    result = check()
    atomic_json(ROOT / 'preflight-status.json', result)
    print(json.dumps(result, ensure_ascii=False, indent=2))
