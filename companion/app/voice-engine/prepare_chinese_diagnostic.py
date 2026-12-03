"""Decode the acquired Chinese recording and prepare one fixed local audition."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess

import imageio_ffmpeg
import numpy as np
import soundfile as sf

from model_files import atomic_json

ROOT = Path(__file__).resolve().parent / 'singing' / 'diagnostics'


def main():
    folder = ROOT / 'chinese-an-jing'
    download = json.loads((folder / 'download.json').read_text(encoding='utf-8'))
    recording = folder / 'source.m4a'
    if hashlib.sha256(recording.read_bytes()).hexdigest() != download['localSha256']:
        raise ValueError('Downloaded recording changed')
    decoded = folder / 'decoded.part.wav'
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-v', 'error', '-xerror', '-y', '-i', str(recording),
                    '-vn', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', str(decoded)], check=True)
    try:
        samples, rate = sf.read(decoded, dtype='float32', always_2d=True)
        duration = len(samples) / rate
        if abs(duration - download['song']['durationSeconds']) > 2 or not np.isfinite(samples).all():
            raise ValueError('Invalid decoded duration or samples')
        start, seconds = 55, 14
        excerpt = samples[start * rate:(start + seconds) * rate]
        if np.max(np.abs(excerpt)) < 1e-5:
            raise ValueError('Silent excerpt')
        output = folder / 'an-jing-55s-69s.wav'
        sf.write(output, excerpt, rate, subtype='PCM_16')
        for filename in ('source.json', 'status.json'):
            old = ROOT / filename
            backup = ROOT / ('previous-english-' + filename)
            if old.exists() and not backup.exists():
                shutil.copy2(old, backup)
        record = {**download, 'title': '安静（中文演唱分步对照）', 'author': '周杰伦；专辑《范特西》',
                  'language': 'zh-CN', 'license': 'QQ音乐账号可访问曲源；版权归权利人，未取得公开再分发许可；仅本地诊断',
                  'sourceAudio': str(recording), 'excerpt': str(output), 'excerptStartSeconds': start,
                  'excerptSeconds': seconds, 'decodedAudioVerified': True, 'sourceDurationSeconds': duration,
                  'sourceSampleRate': rate, 'chorusVerified': False, 'versionVerified': False,
                  'excerptSha256': hashlib.sha256(output.read_bytes()).hexdigest(),
                  'auditoryReview': 'pending'}
        atomic_json(folder / 'source.json', record)
        atomic_json(ROOT / 'source.json', record)
        print(json.dumps({'complete': True, 'sourceDurationSeconds': duration, 'excerptSeconds': seconds}))
    finally:
        decoded.unlink(missing_ok=True)


if __name__ == '__main__':
    main()
