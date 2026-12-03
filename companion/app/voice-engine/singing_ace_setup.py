"""Prepare isolated ACE-Step models from a pinned, publisher-hashed inventory."""
import json
from pathlib import Path

from model_files import atomic_json
from resumable import fetch_verified

ROOT = Path(__file__).resolve().parent / 'singing' / 'ace'


def main():
    inventory = json.loads((ROOT / 'model-inventory.json').read_text(encoding='utf-8'))
    records = []
    try:
        if len(inventory['files']) != 4:
            raise ValueError('Expected four ACE model files')
        for item in inventory['files']:
            name = item['rfilename']
            if Path(name).name != name or not name.endswith('.gguf'):
                raise ValueError('Unsafe model filename')
            atomic_json(ROOT / 'setup-status.json', {'stage': 'downloading', 'currentFile': name,
                        'verified': records, 'ready': False})
            print('Preparing ' + name, flush=True)
            url = f"https://huggingface.co/{inventory['repo']}/resolve/{inventory['revision']}/{name}"
            fetch_verified(ROOT / 'models' / name, url, item['size'], item['lfs']['sha256'],
                           workers=12, request_bytes=4 * 1024 * 1024)
            records.append({'file': name, 'publisherHashVerified': True})
            print('Verified ' + name, flush=True)
        atomic_json(ROOT / 'setup-status.json', {'stage': 'models-verified', 'verified': records,
                    'ready': False, 'generationVerified': False})
    except Exception as error:
        atomic_json(ROOT / 'setup-status.json', {'stage': 'failed', 'verified': records,
                    'ready': False, 'detail': str(error)})
        raise


if __name__ == '__main__':
    main()
