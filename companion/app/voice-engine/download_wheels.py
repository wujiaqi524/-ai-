"""Fetch mirrored CUDA wheels using hashes from the official PyTorch index."""
import json
import urllib.request
import zipfile
from pathlib import Path
from urllib.parse import unquote, urlsplit
from resumable import fetch_verified

ROOT = Path(__file__).resolve().parent
for wheel in json.loads((ROOT / "torch-wheels.json").read_text()):
    original = urlsplit(wheel["url"])
    if original.hostname not in {"download-r2.pytorch.org", "download.pytorch.org"}:
        raise ValueError("Unexpected publisher URL")
    digest = original.fragment.removeprefix("sha256=")
    if len(digest) != 64:
        raise ValueError("Missing publisher hash")
    url = "https://mirrors.aliyun.com/pytorch-wheels/cu126/" + original.path.rsplit("/", 1)[-1]
    target = ROOT / "cache" / "wheels" / unquote(original.path.rsplit("/", 1)[-1])
    with urllib.request.urlopen(urllib.request.Request(url, method="HEAD"), timeout=30) as response:
        size = int(response.headers["Content-Length"])
    fetch_verified(target, url, size, digest)
    if not zipfile.is_zipfile(target):
        raise RuntimeError("Wheel is not a ZIP archive")
print("All PyTorch wheels verified", flush=True)
