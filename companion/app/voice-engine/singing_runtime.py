"""Load pinned local Seed-VC singing models. Never obtains song audio or sends messages."""
import argparse
import json
import os
from pathlib import Path
import sys
from types import SimpleNamespace
from unittest.mock import patch

from model_files import atomic_json
from resumable import matches

ROOT = Path(__file__).resolve().parent / 'singing'


def verified_models(root=ROOT):
    root = Path(root)
    manifest = json.loads((root / 'model-sources.json').read_text(encoding='utf-8'))
    result = {}
    for item in manifest['files']:
        file = root / 'models' / item['path']
        if not file.resolve().is_relative_to((root / 'models').resolve()):
            raise ValueError('Model path outside singing directory')
        if not matches(file, item['size'], item['digest'], item['gitBlob']):
            raise RuntimeError('Singing model missing or unverified: ' + item['path'])
        result[(item['repo'], item['file'])] = file.resolve()
    return result


def load_local_models(audit_file=None):
    models = verified_models()
    sources = json.loads((ROOT / 'sources.json').read_text(encoding='utf-8'))
    runtime = ROOT / 'runtime' / ('seed-vc-' + sources['revision'])
    # Recheck the pinned source installation before executing it.
    from singing_setup import prepare_source
    if prepare_source().resolve() != runtime.resolve():
        raise RuntimeError('Unexpected singing runtime')
    os.environ['HF_HUB_OFFLINE'] = '1'
    os.environ['TRANSFORMERS_OFFLINE'] = '1'
    sys.path.insert(0, str(runtime))
    import inference
    from modules.bigvgan.bigvgan import BigVGAN
    from transformers import WhisperModel, AutoFeatureExtractor

    def local_file(repo, filename='pytorch_model.bin', config_filename=None):
        try:
            file = models[(repo, filename)]
            return (str(file), str(models[(repo, config_filename)])) if config_filename else str(file)
        except KeyError:
            raise RuntimeError('Runtime requested an unpinned model: ' + repo + '/' + filename) from None

    whisper = models[('openai/whisper-small', 'model.safetensors')].parent
    vocoder = models[('nvidia/bigvgan_v2_44khz_128band_512x', 'bigvgan_generator.pt')].parent
    original_bigvgan = BigVGAN.from_pretrained
    original_whisper = WhisperModel.from_pretrained
    original_features = AutoFeatureExtractor.from_pretrained
    original_checkpoint = inference.load_checkpoint

    def checked_checkpoint(model, optimizer, checkpoint_path, **kwargs):
        import torch
        checkpoint = torch.load(checkpoint_path, map_location='cpu')
        weights = checkpoint['net']
        report={}
        for name, network in model.items():
            source_weights = {key.removeprefix('module.'): value for key, value in weights.get(name, {}).items()}
            active=network.state_dict()
            report[name]={'activeParameterTensors':len(list(network.named_parameters())),
                          'checkpointOnlyKeys':sorted(set(source_weights)-set(active))}
            for key, parameter in network.named_parameters():
                if key not in source_weights or source_weights[key].shape != parameter.shape:
                    raise RuntimeError(f'Checkpoint lacks a compatible trained parameter: {name}.{key}')
        loaded=original_checkpoint(model, optimizer, checkpoint_path, **kwargs)
        for name,network in model.items():
            source_weights={key.removeprefix('module.'):value for key,value in weights.get(name,{}).items()}
            for key,parameter in network.named_parameters():
                if not torch.equal(parameter.detach().cpu(),source_weights[key].to(dtype=parameter.dtype)):
                    raise RuntimeError(f'Loaded parameter differs from verified checkpoint: {name}.{key}')
            report[name]['allActiveParametersMatchCheckpoint']=True
        if audit_file:
            atomic_json(Path(audit_file),{'complete':True,'networks':report,
                        'unusedCheckpointKeysAreNotUntrainedActiveParameters':True})
        del checkpoint, weights
        return loaded

    def local_bigvgan(name, **kwargs):
        if name != 'nvidia/bigvgan_v2_44khz_128band_512x':
            raise RuntimeError('Unexpected vocoder identity')
        return original_bigvgan(str(vocoder), local_files_only=True, **kwargs)

    def local_whisper(name, **kwargs):
        if name != 'openai/whisper-small':
            raise RuntimeError('Unexpected speech encoder identity')
        return original_whisper(str(whisper), local_files_only=True, **kwargs)

    def local_features(name, **kwargs):
        if name != 'openai/whisper-small':
            raise RuntimeError('Unexpected feature extractor identity')
        return original_features(str(whisper), local_files_only=True, **kwargs)

    args = SimpleNamespace(f0_condition=True, fp16=True,
                           checkpoint=str(models[('Plachta/Seed-VC', 'DiT_seed_v2_uvit_whisper_base_f0_44k_bigvgan_pruned_ft_ema_v2.pth')]),
                           config=str(models[('Plachta/Seed-VC', 'config_dit_mel_seed_uvit_whisper_base_f0_44k.yml')]))
    # Only map repository identifiers to verified local paths; do not edit upstream files.
    with patch.object(inference, 'load_custom_model_from_hf', side_effect=local_file), \
            patch.object(inference, 'load_checkpoint', side_effect=checked_checkpoint), \
            patch.object(BigVGAN, 'from_pretrained', side_effect=local_bigvgan), \
            patch.object(WhisperModel, 'from_pretrained', side_effect=local_whisper), \
            patch.object(AutoFeatureExtractor, 'from_pretrained', side_effect=local_features):
        return inference.load_models(args)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--verify-load', action='store_true', required=True)
    parser.parse_args()
    try:
        loaded = load_local_models()
        atomic_json(ROOT / 'load-status.json', {'modelLoadVerified': True, 'singingGenerated': False,
                    'singingReview': 'pending', 'qqConnected': False})
        print('Local singing models loaded; singing output still requires a separate test.', flush=True)
    except Exception as error:
        atomic_json(ROOT / 'load-status.json', {'modelLoadVerified': False, 'detail': str(error),
                    'singingGenerated': False, 'singingReview': 'pending', 'qqConnected': False})
        raise
