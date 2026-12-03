"""Prepare pinned Seed-VC source for local auditions; does not generate or send audio."""
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import urllib.request
import uuid
import zipfile

from model_files import atomic_json

ROOT = Path(__file__).resolve().parent / 'singing'


def prepare_source():
    source = json.loads((ROOT / 'sources.json').read_text(encoding='utf-8'))
    revision = source['revision']
    if len(revision) != 40 or any(char not in '0123456789abcdef' for char in revision):
        raise ValueError('Invalid pinned Seed-VC revision')
    url = 'https://codeload.github.com/Plachtaa/seed-vc/zip/' + revision
    if source['sourceArchive'] != url:
        raise ValueError('Unexpected Seed-VC archive source')
    cache = ROOT / 'cache'
    cache.mkdir(parents=True, exist_ok=True)
    archive = cache / (revision + '.zip')
    if not archive.exists():
        partial = archive.with_name(archive.name + '.' + uuid.uuid4().hex[:8] + '.part')
        with urllib.request.urlopen(url, timeout=30) as response, partial.open('xb') as stream:
            size = 0
            while block := response.read(1024 * 1024):
                size += len(block)
                if size > 150 * 1024 * 1024:
                    raise RuntimeError('Source archive exceeded expected size limit')
                stream.write(block)
        with zipfile.ZipFile(partial) as package:
            if package.testzip() is not None:
                raise RuntimeError('Invalid source ZIP')
        partial.rename(archive)
    with archive.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    if source.get('sourceSha256') not in (None, digest):
        raise RuntimeError('Cached source archive identity changed')
    source.update(sourceSha256=digest, sourceHashAuthority='local identity checksum, not a publisher-provided checksum')
    atomic_json(ROOT / 'sources.json', source)
    target = ROOT / 'runtime' / ('seed-vc-' + revision)
    if target.exists():
        manifest = json.loads((target / 'install-manifest.json').read_text(encoding='utf-8'))
        if manifest.get('archiveSha256') != digest:
            raise RuntimeError('Existing source directory has another identity')
        for name, expected in manifest['files'].items():
            file = target / name
            if not file.resolve().is_relative_to(target.resolve()) or not file.is_file():
                raise RuntimeError('Source installation missing a file')
            with file.open('rb') as stream:
                if hashlib.file_digest(stream, 'sha256').hexdigest() != expected:
                    raise RuntimeError('Source installation changed')
        return target
    stage = target.with_name(target.name + '.extract-' + uuid.uuid4().hex[:8])
    stage.mkdir(parents=True)
    prefix = 'seed-vc-' + revision
    files = {}
    with zipfile.ZipFile(archive) as package:
        # Validate every path before writing any repository content.
        for member in package.infolist():
            parts = PurePosixPath(member.filename).parts
            if (not parts or parts[0] != prefix or '..' in parts or '\\' in member.filename
                    or ':' in member.filename or PurePosixPath(member.filename).is_absolute()
                    or (member.external_attr >> 16) & 0o170000 == 0o120000):
                raise RuntimeError('Unsafe source archive path')
        for member in package.infolist():
            relative = PurePosixPath(*PurePosixPath(member.filename).parts[1:])
            if str(relative) == '.' or member.is_dir():
                continue
            file = stage / str(relative)
            if not file.resolve().is_relative_to(stage.resolve()):
                raise RuntimeError('Source file escaped extraction directory')
            file.parent.mkdir(parents=True, exist_ok=True)
            with package.open(member) as src, file.open('xb') as dst:
                shutil.copyfileobj(src, dst)
            with file.open('rb') as stream:
                files[relative.as_posix()] = hashlib.file_digest(stream, 'sha256').hexdigest()
    if not (stage / 'inference.py').is_file() or not (stage / 'LICENSE').is_file():
        raise RuntimeError('Source archive lacks required files')
    atomic_json(stage / 'install-manifest.json', {'revision': revision, 'archiveSha256': digest, 'files': files})
    stage.rename(target)
    return target


if __name__ == '__main__':
    try:
        target = prepare_source()
        atomic_json(ROOT / 'setup-status.json', {'stage': 'source-prepared', 'sourceDirectory': str(target),
                    'modelReady': False, 'sourceAudioReady': (ROOT / 'input' / '安静-副歌.wav').is_file(),
                    'singingReview': 'pending', 'qqConnected': False})
        print(json.dumps({'stage': 'source-prepared', 'sourceDirectory': str(target)}, ensure_ascii=False))
    except Exception as error:
        atomic_json(ROOT / 'setup-status.json', {'stage': 'failed', 'failedStage': 'source-preparation',
                    'detail': str(error), 'modelReady': False, 'singingReview': 'pending', 'qqConnected': False})
        raise
