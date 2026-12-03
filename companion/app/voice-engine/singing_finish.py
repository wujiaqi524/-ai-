"""Finish model preparation and a bounded load check, without creating or sending songs."""
import json
from pathlib import Path
import subprocess
import sys

from model_files import atomic_json

ENGINE = Path(__file__).resolve().parent
ROOT = ENGINE / 'singing'


def main():
    stages = [
        ('download-and-verify', [sys.executable, '-u', str(ENGINE / 'singing_models.py'), '--workers', '12'], 14400),
        ('load-check', [str(ROOT / 'env' / 'Scripts' / 'python.exe'), '-u', str(ENGINE / 'singing_runtime.py'), '--verify-load'], 600),
    ]
    for stage, command, timeout in stages:
        atomic_json(ROOT / 'preparation-status.json', {'stage': stage, 'complete': False, 'singingGenerated': False,
                    'singingReview': 'pending', 'qqConnected': False})
        from breeze_catalog import refresh_catalog
        refresh_catalog()
        print('Starting ' + stage, flush=True)
        try:
            completed = subprocess.run(command, cwd=ENGINE, timeout=timeout, check=False)
            if completed.returncode != 0:
                raise RuntimeError(f'{stage} exited with {completed.returncode}; see preparation log')
        except Exception as error:
            atomic_json(ROOT / 'preparation-status.json', {'stage': 'failed', 'failedStage': stage, 'detail': str(error),
                        'complete': False, 'singingGenerated': False, 'singingReview': 'pending', 'qqConnected': False})
            refresh_catalog()
            raise
    atomic_json(ROOT / 'preparation-status.json', {'stage': 'load-verified', 'complete': True,
                'singingGenerated': False, 'singingReview': 'pending', 'qqConnected': False})
    refresh_catalog()
    print('Models downloaded, verified and loaded. Singing audition not yet generated.', flush=True)


if __name__ == '__main__':
    main()
