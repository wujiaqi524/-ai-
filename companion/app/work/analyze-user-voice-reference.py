"""Separate a short authorized video excerpt locally for style analysis only."""
import json
import argparse
from pathlib import Path
import subprocess
import sys

parser = argparse.ArgumentParser()
parser.add_argument('--source')
parser.add_argument('--name', default='user-style-20261130')
args = parser.parse_args()
if not args.name.replace('-', '').isalnum():
    raise ValueError('Invalid private analysis name')
app = Path(__file__).resolve().parent.parent
engine = app / 'voice-engine'
private = engine / 'singing/private' / args.name
private.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(engine))
from singing_separate import separate
audio_python = Path('C:/Users/25220/.codex/tools/audio-understanding/.venv/Scripts/python.exe')
decoder = subprocess.check_output([str(audio_python), '-c',
    'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'], text=True).strip()
source = Path(args.source) if args.source else Path('F:/WX/HuanCun/xwechat_files/wxid_60xae20n37vf22_02d7/msg/video/2026-11/05573fdc1caec50271659013811520d4.mp4')
excerpt = private / 'excerpt.wav'
if not excerpt.exists():
    subprocess.run([decoder, '-v', 'error', '-i', str(source), '-t', '20', '-vn', '-ac', '2',
        '-ar', '44100', '-c:a', 'pcm_f32le', str(excerpt)], check=True, timeout=30)
result = separate(excerpt, technical_test=True)
output = Path(result['vocals']).parent.resolve()
assert output.is_relative_to((engine / 'singing/output').resolve())
destination = private / 'separated'
assert not destination.exists()
output.rename(destination)
result['vocals'] = str(destination / 'vocals.wav')
result['accompaniment'] = str(destination / 'accompaniment.wav')
(private / 'separation.json').write_text(json.dumps(result, indent=2)+'\n', encoding='utf-8')
print(json.dumps({'analyzedExcerptSeconds': result['durationSeconds'],
    'localSeparationComplete': True, 'vocals': str(destination / 'vocals.wav'),
    'voiceCloningPerformed': False, 'qqMessagesSent': 0}), flush=True)
