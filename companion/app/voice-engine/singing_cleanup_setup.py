"""Acquire a checksum-pinned, less-aggressive vocal dereverberation model."""
import hashlib
import json
from pathlib import Path
import subprocess

from model_files import atomic_json

ROOT = Path(__file__).resolve().parent / 'singing'
REVISION = 'cef05ad2b5b3145ea5c149d3ad5d1f8439b34d06'
MODEL = 'dereverb_mel_band_roformer_less_aggressive_anvuew_sdr_18.8050.ckpt'
CONFIG = 'dereverb_mel_band_roformer_anvuew.yaml'
FILES = [(MODEL, 913107578, '0db8f1b41c00cead1112e967262a12802fd32e76c0c3a8eb207e772bae25d07b'),
         (CONFIG, 1846, '66963a9d60756076506a230b4e503c553a3beb7b4e9a10e6bcc73dee9dbd4866')]


def sha256(file):
    with Path(file).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def acquire():
    directory = ROOT / 'models' / 'vocal-cleanup'
    directory.mkdir(parents=True, exist_ok=True)
    for name, size, checksum in FILES:
        target = directory / name
        if target.exists():
            if target.stat().st_size != size or sha256(target) != checksum:
                raise ValueError('Existing cleanup file failed verification: ' + name)
            continue
        part = target.with_name(name + '.part')
        urls = ['https://hf-mirror.com/anvuew/dereverb_mel_band_roformer/resolve/' + REVISION + '/' + name,
                'https://github.com/nomadkaraoke/python-audio-separator/releases/download/model-configs/' + name]
        for url in urls:
            print('Acquiring ' + name + ' from ' + url.split('/')[2], flush=True)
            # Each fallback starts a fresh response; never append across changing resources.
            engine = ROOT.parent
            result = subprocess.run([str(engine.parents[2] / 'node' / 'node.exe'),
                str(engine / 'singing_download.mjs'), '--url', url, '--output', str(part),
                '--bytes', str(size), '--sha256', checksum])
            if result.returncode == 0 and part.stat().st_size == size and sha256(part) == checksum:
                part.rename(target)
                break
        else:
            raise RuntimeError('Could not acquire verified cleanup file: ' + name)
    manifest = {'modelPage': 'https://huggingface.co/anvuew/dereverb_mel_band_roformer',
        'license': 'GPL-3.0', 'runner': 'audio-separator==0.48.0', 'revision': REVISION,
        'hashAuthority': 'model HF LFS metadata agrees with packaged checksums; config Git blob SHA1 5a96f4388b696daebc2e35dd185af1daadc14753 verified before deriving SHA256',
        'files': [{'name': name, 'size': size, 'sha256': checksum} for name, size, checksum in FILES]}
    atomic_json(directory / 'manifest.json', manifest)
    print(json.dumps({'verified': True, 'directory': str(directory)}), flush=True)


if __name__ == '__main__':
    acquire()
