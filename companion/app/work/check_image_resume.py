import hashlib
import json
from pathlib import Path
import sys
import tempfile
sys.path.insert(0, 'E:/NimuQDock-dsh/companion/app/image-engine')
from download_integrity import segment_directory, assemble_verified

with tempfile.TemporaryDirectory(prefix='image-resume-', dir='E:/NimuQDock-dsh/companion/app/work') as temp:
    root = Path(temp)
    model = root / 'model.bin'
    model.write_bytes(b'prefix')
    legacy = root / 'parts'
    legacy.mkdir()
    (legacy / 'prefix.json').write_text(json.dumps({'bytes': 6}))
    assert segment_directory(root, 6) == legacy
    assert segment_directory(root, 7) != legacy
    chunks = [root / 'a.part', root / 'b.part']
    chunks[0].write_bytes(b'one')
    chunks[1].write_bytes(b'two')
    # Interrupted/stale assembly is ignored; failed verification preserves prefix.
    (root / 'model.bin.assembling').write_bytes(b'old interrupted bytes')
    try:
        assemble_verified(model, chunks, 12, 'wrong-digest')
        raise AssertionError('Invalid checksum accepted')
    except RuntimeError:
        pass
    assert model.read_bytes() == b'prefix'
    correct = b'prefixonetwo'
    assemble_verified(model, chunks, len(correct), hashlib.sha256(correct).hexdigest())
    assert model.read_bytes() == correct
    assert not (root / 'model.bin.assembling').exists()
print('PASS: prefix-specific cached segments, interrupted assembly recovery, checksum refusal preserves prefix, verified atomic replacement; no network or QQ')
