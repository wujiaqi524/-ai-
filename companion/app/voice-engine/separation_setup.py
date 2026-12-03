"""Fetch the official single-model HTDemucs checkpoint, checking its published hash prefix."""
import hashlib
import json
from pathlib import Path
import urllib.request

from model_files import atomic_json

ROOT = Path(__file__).resolve().parent / 'singing'
NAME = '955717e8-8726e21a.th'
SIZE = 84141911
URL = 'https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/' + NAME


def prepare():
    target = ROOT / 'models' / 'demucs' / NAME
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists():
        partial = target.with_suffix('.th.part')
        offset = partial.stat().st_size if partial.exists() else 0
        if offset > SIZE:
            raise RuntimeError('Invalid partial Demucs model size')
        if offset < SIZE:
            request = urllib.request.Request(URL, headers={'Range': f'bytes={offset}-{SIZE-1}'})
            with urllib.request.urlopen(request, timeout=45) as response:
                if response.status != 206 or response.headers.get('Content-Range') != f'bytes {offset}-{SIZE-1}/{SIZE}':
                    raise RuntimeError('Demucs source did not honor resume range')
                with partial.open('ab') as stream:
                    while offset < SIZE:
                        block = response.read(min(1024 * 1024, SIZE - offset))
                        if not block:
                            raise RuntimeError('Incomplete Demucs download; resume retained')
                        stream.write(block)
                        offset += len(block)
        if partial.stat().st_size != SIZE:
            raise RuntimeError('Incorrect Demucs checkpoint length')
        digest = hashlib.sha256(partial.read_bytes()).hexdigest()
        if not digest.startswith('8726e21a'):
            raise RuntimeError('Demucs publisher checksum prefix mismatch')
        partial.rename(target)
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    if target.stat().st_size != SIZE or not digest.startswith('8726e21a'):
        raise RuntimeError('Demucs checkpoint size or checksum mismatch')
    receipt = target.parent / 'manifest.json'
    if receipt.exists() and json.loads(receipt.read_text(encoding='utf-8'))['sha256'] != digest:
        raise RuntimeError('Demucs checkpoint differs from recorded identity')
    atomic_json(receipt, {'model': 'htdemucs', 'demucsVersion': '4.0.1', 'file': NAME, 'size': SIZE,
                'url': URL, 'sha256': digest, 'publisherHashPrefix': '8726e21a',
                'checksumNote': 'Publisher provides 8-character SHA-256 prefix in filename; full SHA-256 computed locally.'})
    return target


if __name__ == '__main__':
    print(prepare(), flush=True)
