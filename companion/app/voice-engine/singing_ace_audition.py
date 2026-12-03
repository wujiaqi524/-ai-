"""Generate an original vocal song, then convert it to the saved A voice for review."""
import json
import os
from pathlib import Path
import subprocess
import time
import uuid

from model_files import atomic_json

ENGINE = Path(__file__).resolve().parent
ROOT = ENGINE / 'singing' / 'ace'


def main():
    import soundfile as sf
    from singing_task import execute
    setup = json.loads((ROOT / 'setup-status.json').read_text(encoding='utf-8'))
    if setup.get('stage') != 'models-verified':
        raise RuntimeError('Run singing_ace_setup.py successfully first')
    output = ROOT / 'output' / (time.strftime('%Y%m%d-%H%M%S') + '-' + uuid.uuid4().hex[:6])
    output.mkdir(parents=True)
    status = ROOT / 'audition-status.json'
    request = {
        'caption': 'Mandarin acoustic pop, intimate clear youthful female singing, warm natural phrasing, '
                   'gentle expressive melody, soft piano and acoustic guitar, short vocal excerpt, vocals start immediately',
        'lyrics': '[Verse]\n晚风轻轻绕过窗台\n你把今天慢慢说来\n[Chorus]\n把小小烦恼交给云彩\n明天醒来又是晴朗的海',
        'vocal_language': 'zh', 'duration': 20, 'bpm': 88, 'keyscale': 'C major',
        'timesignature': '4', 'seed': 42, 'lm_batch_size': 1, 'synth_batch_size': 1,
        'inference_steps': 8, 'guidance_scale': 1.0, 'shift': 3.0, 'output_format': 'wav16',
        'lm_model': 'acestep-5Hz-lm-0.6B-Q8_0.gguf', 'synth_model': 'acestep-v15-turbo-Q8_0.gguf',
    }
    atomic_json(output / 'request.json', request)
    # This machine enumerates Intel UHD as Vulkan0 and RTX 4060 as Vulkan1.
    device = 'Vulkan1'
    env = {**os.environ, 'GGML_BACKEND': device}
    from breeze_catalog import update_catalog
    stage = 'lm'
    try:
        for stage, binary, filename in [('lm', 'ace-lm.exe', 'request.json'),
                                         ('synthesis', 'ace-synth.exe', 'request0.json')]:
            atomic_json(status, {'complete': False, 'stage': stage, 'output': str(output), 'singingReview': 'pending'})
            update_catalog()
            command = [str(ROOT / 'runtime' / binary), '--models', str(ROOT / 'models'),
                       '--request', str(output / filename), '--device', device]
            print(stage + ': running', flush=True)
            with (output / (stage + '.log')).open('w', encoding='utf-8') as log:
                subprocess.run(command, stdout=log, stderr=subprocess.STDOUT, env=env, timeout=900, check=True)
        source = output / 'request00.wav'
        info = sf.info(source)
        if not 15 <= info.duration <= 25:
            raise RuntimeError('Unexpected generated duration')
        atomic_json(ROOT / 'setup-status.json', {**setup, 'ready': True, 'generationVerified': True,
                    'generatedSource': str(source), 'auditoryReview': 'pending'})
        stage = 'convert-to-A'
        atomic_json(status, {'complete': False, 'stage': stage, 'source': str(source), 'singingReview': 'pending'})
        update_catalog()
        result = execute(source, seconds=min(20., info.duration), steps=30, timeout=900)
        atomic_json(status, {'complete': True, 'stage': 'awaiting-review', 'source': str(source),
                    'audio': result['audio'], 'result': result, 'lyrics': request['lyrics'],
                    'sourceType': 'original-lyrics-generated-vocals', 'device': device,
                    'singingReview': 'pending', 'qqConnected': False})
        update_catalog()
        print(json.dumps({'complete': True, 'audio': result['audio'], 'singingReview': 'pending'}), flush=True)
    except BaseException as error:
        atomic_json(status, {'complete': False, 'stage': 'failed', 'failedStage': stage, 'output': str(output), 'error': str(error),
                    'singingReview': 'pending', 'qqConnected': False})
        update_catalog()
        raise


if __name__ == '__main__':
    main()
