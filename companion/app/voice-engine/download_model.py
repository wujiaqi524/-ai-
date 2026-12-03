"""Download a pinned official model with resumable files and publisher hashes."""
import concurrent.futures
import argparse
from resumable import fetch_verified
from model_files import ROOT, REPO, REVISION, DEST, valid, load_tree, atomic_json


def download(item):
    target = DEST / item["path"]
    if not target.resolve().is_relative_to(DEST.resolve()):
        raise ValueError("Invalid model path")
    if valid(target, item):
        return {"file": item["path"], "bytes": item["size"], "verified": True}
    if target.exists():
        raise RuntimeError(f"Existing invalid file: {target}")
    target.parent.mkdir(parents=True, exist_ok=True)
    # ModelScope is an official distribution linked by Qwen. Verify every byte
    # against the pinned Hugging Face revision before accepting its files.
    url = f"https://modelscope.cn/models/{REPO}/resolve/master/{item['path']}"
    digest = item["lfs"]["oid"] if item.get("lfs") else item["oid"]
    fetch_verified(target, url, item["size"], digest, git_blob=not bool(item.get("lfs")))
    print(f"Verified: {item['path']} ({item['size']} bytes)", flush=True)
    return {"file": item["path"], "bytes": item["size"], "sha256": item.get("lfs", {}).get("oid"), "verified": True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--refresh-tree", action="store_true", help="Refresh the pinned inventory; reuse cached inventory on network failure")
    parser.add_argument("--verify-only", action="store_true", help="Verify local files without any network requests")
    args = parser.parse_args()
    files = load_tree(offline=args.verify_only, refresh=args.refresh_tree)
    print(f"Official model: {REPO}@{REVISION}; {len(files)} files, {sum(item['size'] for item in files)} bytes", flush=True)
    if args.verify_only:
        from model_files import model_issues
        issues = model_issues(files=files)
        if issues:
            raise RuntimeError("Model is not ready:\n" + "\n".join(issues))
        print("All local model files verified", flush=True)
        return
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as executor:
        records = list(executor.map(download, files))
    atomic_json(ROOT / "model-manifest.json", {"repository": REPO, "revision": REVISION, "source": f"https://modelscope.cn/models/{REPO}", "hashSource": f"https://huggingface.co/{REPO}/tree/{REVISION}", "files": records})
    print("All model files verified", flush=True)


if __name__ == "__main__":
    main()
