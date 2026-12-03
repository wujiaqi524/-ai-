"""Pure local file helpers. No networking, QQ or process startup."""
import hashlib
import json
from pathlib import Path

def segment_directory(root, prefix_bytes):
    root = Path(root)
    legacy = root / 'parts'
    try:
        if json.loads((legacy / 'prefix.json').read_text(encoding='utf-8'))['bytes'] == prefix_bytes:
            return legacy
    except (OSError, ValueError, KeyError):
        pass
    directory = root / ('parts-prefix-%d' % prefix_bytes)
    directory.mkdir(parents=True, exist_ok=True)
    return directory

def assemble_verified(model, parts, expected_bytes, expected_hash):
    model = Path(model)
    temporary = model.with_name(model.name + '.assembling')
    digest = hashlib.sha256()
    written = 0
    with temporary.open('wb') as target:
        sources = ([model] if model.exists() else []) + list(parts)
        for file in sources:
            with Path(file).open('rb') as source:
                for data in iter(lambda: source.read(1024 * 1024), b''):
                    target.write(data)
                    digest.update(data)
                    written += len(data)
        target.flush()
    if written != expected_bytes or digest.hexdigest() != expected_hash:
        raise RuntimeError('Model checksum mismatch; original prefix preserved')
    temporary.replace(model)

