"""Bounded parallel HTTP ranges with persistent chunks and final publisher hash."""
import concurrent.futures
import hashlib
import json
import shutil
import time
import urllib.request
from pathlib import Path


def matches(file, size, digest, git_blob=False):
    if not file.exists() or file.stat().st_size != size:
        return False
    result = hashlib.sha1() if git_blob else hashlib.sha256()
    if git_blob:
        result.update(f"blob {size}\0".encode())
    with file.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            result.update(block)
    return result.hexdigest() == digest


def fetch_verified(target, url, size, digest, git_blob=False, request_bytes=512 * 1024, workers=8):
    if type(request_bytes) is not int or not 0 < request_bytes <= 4 * 1024 * 1024:
        raise ValueError("Request size must be an integer between 1 byte and 4 MiB")
    if type(workers) is not int or not 1 <= workers <= 16:
        raise ValueError("Download workers must be an integer between 1 and 16")
    target = Path(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    if matches(target, size, digest, git_blob):
        return
    if target.exists():
        raise RuntimeError(f"Existing file has an unexpected hash: {target.name}")
    prefix = target.with_name(target.name + ".part")
    if matches(prefix, size, digest, git_blob):
        prefix.rename(target)
        return
    chunks = target.with_name(target.name + ".ranges")
    chunks.mkdir(exist_ok=True)
    state_file = chunks / "state.json"
    state = {"bytes": size, "digest": digest, "baseOffset": prefix.stat().st_size if prefix.exists() else 0}
    if state_file.exists():
        stored = json.loads(state_file.read_text())
        if stored != state:
            raise RuntimeError(f"Download identity or prefix changed: {target.name}")
    else:
        state_file.write_text(json.dumps(state), encoding="utf-8")
    base = state["baseOffset"]
    if base > size:
        raise RuntimeError("Partial file exceeds expected length")
    ranges = [(start, min(start + 4 * 1024 * 1024, size)) for start in range(base, size, 4 * 1024 * 1024)]

    def part_file(start):
        return chunks / f"{start}.part"

    def get_range(pair):
        start, end = pair
        part = part_file(start)
        length = part.stat().st_size if part.exists() else 0
        if length > end - start:
            raise RuntimeError("Invalid chunk size")
        failures = 0
        while length < end - start:
            offset = start + length
            request_end = min(offset + request_bytes, end)
            try:
                request = urllib.request.Request(url, headers={"Range": f"bytes={offset}-{request_end-1}"})
                with urllib.request.urlopen(request, timeout=45) as response:
                    expected = f"bytes {offset}-{request_end-1}/{size}"
                    if response.status != 206 or response.headers.get("Content-Range") != expected:
                        raise RuntimeError("Server did not honor the requested range")
                    with part.open("ab", buffering=0) as output:
                        while length < request_end - start:
                            data = response.read(min(128 * 1024, request_end - start - length))
                            if not data:
                                raise RuntimeError("Incomplete range response")
                            output.write(data)
                            length += len(data)
                failures = 0
            except Exception as error:
                length = part.stat().st_size if part.exists() else 0
                if start + length > offset:
                    failures = 0
                else:
                    failures += 1
                if failures >= 3:
                    raise RuntimeError(f"Range {start} failed ({type(error).__name__})") from None
                time.sleep(2)

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as executor:
        futures = [executor.submit(get_range, pair) for pair in ranges]
        last_notice = 0
        for future in concurrent.futures.as_completed(futures):
            future.result()
            if time.monotonic() - last_notice >= 20:
                received = base + sum(p.stat().st_size for p in chunks.glob("*.part"))
                print(f"{target.parent.name}/{target.name}: {received}/{size} bytes", flush=True)
                last_notice = time.monotonic()
    assembled = target.with_name(target.name + ".assembled.part")
    with assembled.open("wb") as output:
        if base:
            with prefix.open("rb") as source:
                shutil.copyfileobj(source, output, 1024 * 1024)
        for start, end in ranges:
            with part_file(start).open("rb") as source:
                shutil.copyfileobj(source, output, 1024 * 1024)
    if not matches(assembled, size, digest, git_blob):
        raise RuntimeError(f"Publisher hash mismatch: {target.name}; partial files preserved")
    assembled.rename(target)
    # Only exact temporary paths created by this downloader are removed.
    for start, end in ranges:
        part_file(start).unlink()
    state_file.unlink()
    chunks.rmdir()
    if prefix.exists():
        prefix.unlink()
    print(f"Verified {target.name}: {size} bytes", flush=True)
