"""Pinned model inventory, cached independently of the download's progress."""
import hashlib
import json
import os
import re
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parent
REPO = "Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice"
REVISION = "85e237c12c027371202489a0ec509ded67b5e4b5"
DEST = ROOT / "models" / "qwen3-tts-0.6b-customvoice"
TREE_URL = f"https://huggingface.co/api/models/{REPO}/tree/{REVISION}?recursive=true"
TREE_CACHE = ROOT / "cache" / "model-tree.json"
REQUIRED = {
    "config.json", "generation_config.json", "model.safetensors",
    "tokenizer_config.json", "vocab.json", "merges.txt", "preprocessor_config.json",
    "speech_tokenizer/config.json", "speech_tokenizer/model.safetensors",
    "speech_tokenizer/preprocessor_config.json",
}


def validate_files(items):
    if not isinstance(items, list) or not items:
        raise ValueError("Model inventory must be a non-empty list")
    files, seen = [], set()
    for item in items:
        if not isinstance(item, dict) or item.get("type") not in ("file", "directory"):
            raise ValueError("Invalid model inventory entry")
        name = item.get("path")
        if (not isinstance(name, str) or not name or "\\" in name or ":" in name
                or any(ord(c) < 32 for c in name) or PurePosixPath(name).is_absolute()
                or any(p in ("", ".", "..") or p.endswith((".", " ")) for p in name.split("/"))):
            raise ValueError("Unsafe model inventory path")
        key = name.casefold()
        if key in seen:
            raise ValueError("Duplicate model inventory path")
        seen.add(key)
        if item["type"] == "directory" or name == ".gitattributes":
            continue
        size = item.get("size")
        if type(size) is not int or size <= 0:
            raise ValueError(f"Invalid file size: {name}")
        lfs = item.get("lfs")
        if lfs is not None and not isinstance(lfs, dict):
            raise ValueError(f"Invalid LFS metadata: {name}")
        digest = lfs.get("oid") if isinstance(lfs, dict) else item.get("oid")
        pattern = r"[0-9a-f]{64}" if lfs is not None else r"[0-9a-f]{40}"
        if not isinstance(digest, str) or not re.fullmatch(pattern, digest):
            raise ValueError(f"Missing publisher hash: {name}")
        if lfs is not None and lfs.get("size") != size:
            raise ValueError(f"LFS size mismatch: {name}")
        files.append(item)
    missing = REQUIRED - {item["path"] for item in files}
    if missing:
        raise ValueError("Incomplete model inventory: " + ", ".join(sorted(missing)))
    return files


def atomic_json(target, value):
    target = Path(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=target.parent,
                                         prefix=target.name + ".", suffix=".part", delete=False) as stream:
            temporary = Path(stream.name)
            json.dump(value, stream, ensure_ascii=False, indent=2)
        os.replace(temporary, target)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def cached_tree(cache=TREE_CACHE):
    value = json.loads(Path(cache).read_text(encoding="utf-8"))
    if (value.get("repository"), value.get("revision"), value.get("source")) != (REPO, REVISION, TREE_URL):
        raise ValueError("Cached inventory belongs to another model, revision or source")
    return validate_files(value.get("files"))


def load_tree(*, cache=TREE_CACHE, offline=False, refresh=False, opener=None, sleep=time.sleep):
    cached, cache_error = None, None
    try:
        cached = cached_tree(cache)
    except (OSError, ValueError, TypeError, AttributeError) as error:
        cache_error = type(error).__name__
    if cached is not None and (offline or not refresh):
        print("Using cached pinned model inventory", flush=True)
        return cached
    if offline:
        raise RuntimeError(f"No valid pinned inventory cache ({cache_error}); run download_model.py online first")
    opener = opener or urllib.request.urlopen
    for attempt in range(3):
        try:
            with opener(TREE_URL, timeout=15) as response:
                if response.headers.get("Link"):
                    raise ValueError("Unexpected paginated model inventory")
                files = validate_files(json.load(response))
            atomic_json(cache, {"repository": REPO, "revision": REVISION, "source": TREE_URL, "files": files})
            return files
        except (OSError, TimeoutError, urllib.error.URLError) as error:
            # Log the class only; redirects may include temporary signed URLs.
            print(f"Model inventory request {attempt + 1}/3 failed ({type(error).__name__})", flush=True)
            if isinstance(error, urllib.error.HTTPError) and error.code not in (408, 429, 500, 502, 503, 504):
                break
            delay = 2 * (attempt + 1)
            if isinstance(error, urllib.error.HTTPError) and error.code == 429:
                retry_after = error.headers.get("Retry-After", "") if error.headers else ""
                if retry_after:
                    # Do not retry early when the server asks for a longer wait.
                    if not retry_after.isdigit() or int(retry_after) > 30:
                        break
                    delay = max(delay, int(retry_after))
            if attempt < 2:
                sleep(delay)
    if cached is not None:
        print("Network unavailable; using cached pinned inventory", flush=True)
        return cached
    raise RuntimeError("Could not fetch pinned model inventory; partial downloads preserved. Retry download_model.py; see logs.")


def valid(file, item):
    if not file.is_file() or file.stat().st_size != item["size"]:
        return False
    lfs = item.get("lfs")
    digest = hashlib.sha256() if lfs else hashlib.sha1()
    if not lfs:
        digest.update(f"blob {item['size']}\0".encode())
    with file.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest() == (lfs["oid"] if lfs else item["oid"])


def model_issues(model=DEST, files=None):
    files = cached_tree() if files is None else validate_files(files)
    model = Path(model).resolve()
    issues = []
    for item in files:
        target = model / item["path"]
        if not target.resolve().is_relative_to(model):
            issues.append(f"Path escapes model directory: {item['path']}")
        elif not target.is_file():
            issues.append(f"Missing: {item['path']} (partial files are not ready)")
        elif not valid(target, item):
            issues.append(f"Size or publisher hash mismatch: {item['path']}")
    return issues
