"""Download pinned singing model files with resumable ranges and publisher hashes."""
import argparse
import json
from pathlib import Path

from model_files import atomic_json
from resumable import fetch_verified, matches

ROOT = Path(__file__).resolve().parent / 'singing'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--verify-only', action='store_true')
    parser.add_argument('--workers', type=int, default=8)
    args = parser.parse_args()
    if not 1 <= args.workers <= 16:
        parser.error('Use 1-16 download workers')
    manifest = json.loads((ROOT / 'model-sources.json').read_text(encoding='utf-8'))
    records = []
    try:
        for item in manifest['files']:
            target = ROOT / 'models' / item['path']
            if not target.resolve().is_relative_to((ROOT / 'models').resolve()):
                raise ValueError('Model path outside singing directory')
            if not args.verify_only:
                print('Preparing ' + item['path'], flush=True)
                atomic_json(ROOT / 'model-status.json', {'stage': 'downloading', 'currentFile': item['path'],
                            'verified': records, 'modelReady': False, 'singingReview': 'pending'})
                fetch_verified(target, item['url'], item['size'], item['digest'],
                               git_blob=item['gitBlob'], workers=args.workers, request_bytes=4 * 1024 * 1024)
            verified = matches(target, item['size'], item['digest'], item['gitBlob'])
            records.append({'path': item['path'], 'verified': verified, 'size': item['size']})
            print(json.dumps(records[-1]), flush=True)
        complete = all(record['verified'] for record in records)
        atomic_json(ROOT / 'model-status.json', {'stage': 'verified' if complete else 'incomplete',
                    'verified': records, 'modelReady': complete, 'loadVerified': False, 'singingReview': 'pending'})
        return 0 if complete else 1
    except Exception as error:
        atomic_json(ROOT / 'model-status.json', {'stage': 'failed', 'detail': str(error),
                    'verified': records, 'modelReady': False, 'singingReview': 'pending'})
        raise


if __name__ == '__main__':
    raise SystemExit(main())
