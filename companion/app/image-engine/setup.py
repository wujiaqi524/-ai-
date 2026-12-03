"""Resumable, hash-checked model setup. Generates one local preview; never QQ."""
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import subprocess
import threading
import time
import urllib.request
import urllib.error
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from download_integrity import segment_directory, assemble_verified

ROOT = Path(__file__).resolve().parent
MODEL = ROOT / 'models/dreamshaper8-lcm.safetensors'
TOTAL = 2133804992
SHA = 'a4f3e1526c5dc4fcbe342f5c410d83ae202c7a415fcefcbb92e0f93fcd0a87c3'
URL = 'https://huggingface.co/Lykon/DreamShaper/resolve/228d79cb20811466f5c5710aa91f05dabd0b8a14/DreamShaper8_LCM.safetensors?download=true'
LOCK = threading.Lock()
COOLDOWN = 0
BASE = MODEL.stat().st_size if MODEL.exists() else 0
PARTS = segment_directory(ROOT / 'models', BASE)
DONE = BASE

def status(stage, **kwargs):
    data = {'stage': stage, 'bytes': DONE, 'total': TOTAL, 'updatedAt': time.strftime('%Y-%m-%d %H:%M:%S'), **kwargs}
    temp = ROOT / 'status.tmp'
    temp.write_text(json.dumps(data), encoding='utf-8')
    temp.replace(ROOT / 'status.json')

def part(job):
    global COOLDOWN, DONE
    index, start, end = job
    target = PARTS / ('%05d.part' % index)
    expected = end - start + 1
    for attempt in range(30):
        while time.time() < COOLDOWN:
            time.sleep(min(10, max(0.1, COOLDOWN - time.time())))
        existing = target.stat().st_size if target.exists() else 0
        if existing == expected:
            with LOCK:
                DONE += expected
                status('downloading')
            return target
        if existing > expected:
            raise RuntimeError('Oversized cached segment')
        try:
            request_start = start + existing
            req = urllib.request.Request(URL, headers={'Range': 'bytes=%d-%d' % (request_start, end), 'User-Agent': 'Companion-Image-Setup'})
            with urllib.request.urlopen(req, timeout=60) as response:
                if response.status != 206 or response.headers.get('Content-Range') != 'bytes %d-%d/%d' % (request_start, end, TOTAL):
                    raise RuntimeError('Server did not honor range')
                with target.open('ab') as output:
                    while True:
                        chunk = response.read(256 * 1024)
                        if not chunk:
                            break
                        output.write(chunk)
                if target.stat().st_size != expected:
                    raise RuntimeError('Incomplete segment')
        except urllib.error.HTTPError as error:
            if error.code == 429:
                delay = error.headers.get('Retry-After', '')
                with LOCK:
                    COOLDOWN = max(COOLDOWN, time.time() + max(60, int(delay) if delay.isdigit() else 300))
                    status('rate-limit-cooldown')
            else:
                time.sleep(min(60, 5 * (attempt + 1)))
        except Exception as error:
            print('segment retry', index, type(error).__name__, flush=True)
            time.sleep(min(60, 5 * (attempt + 1)))
    raise RuntimeError('Download retries exhausted')

try:
    status('downloading')
    jobs = [(index, start, min(start + 8 * 1024 * 1024, TOTAL) - 1) for index, start in enumerate(range(BASE, TOTAL, 8 * 1024 * 1024))]
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        files = list(pool.map(part, jobs))
    status('verifying')
    # Assembly is atomic: interruption cannot corrupt the resumable prefix.
    assemble_verified(MODEL, files, TOTAL, SHA)
    exe = ROOT / 'bin/sd-cli.exe'
    subprocess.run([str(exe), '--help'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=15, creationflags=subprocess.CREATE_NO_WINDOW)
    status('local-preview')
    preview = ROOT / 'output/setup-preview.png'
    env = dict(os.environ, TEMP=str(ROOT / 'tmp'), TMP=str(ROOT / 'tmp'), LOCALAPPDATA=str(ROOT / 'cache'))
    for folder in ('tmp', 'cache'):
        (ROOT / folder).mkdir(exist_ok=True)
    # Wait for enough free VRAM; do not interrupt voice experiments or other apps.
    for _ in range(360):
        try:
            used = int(subprocess.check_output(['nvidia-smi', '--query-gpu=memory.used', '--format=csv,noheader,nounits'], timeout=5, creationflags=subprocess.CREATE_NO_WINDOW).decode().strip().splitlines()[0])
            if used < 4500:
                break
        except Exception:
            break
        status('waiting-for-gpu')
        time.sleep(30)
    command = [str(exe), '-m', str(MODEL), '-p', 'a cute blue whale floating among soft clouds, anime illustration, clean lines', '-o', str(preview), '--steps', '6', '--cfg-scale', '1', '--sampling-method', 'lcm', '-W', '512', '-H', '512', '--seed', '42', '--vae-tiling', '--clip-on-cpu', '--vae-on-cpu']
    started = time.time()
    with (ROOT / 'preview.log').open('w', encoding='utf-8') as log:
        subprocess.run(command, cwd=str(ROOT), env=env, stdout=log, stderr=log, check=True, timeout=300, creationflags=subprocess.CREATE_NO_WINDOW)
    if not preview.exists() or preview.stat().st_size < 8000 or preview.read_bytes()[:8] != b'\x89PNG\r\n\x1a\n':
        raise RuntimeError('Local preview validation failed')
    ready = {'ok': True, 'exe': str(exe), 'model': str(MODEL), 'sha256': SHA, 'preview': str(preview), 'previewSeconds': round(time.time() - started, 2)}
    (ROOT / 'ready.json').write_text(json.dumps(ready), encoding='utf-8')
    status('ready', **ready)
    print('READY: model verified, local preview generated; zero QQ sends', flush=True)
except Exception as error:
    status('failed', error=str(error))
    print('FAILED:', error, flush=True)
    raise
