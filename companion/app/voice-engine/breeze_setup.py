"""Prepare an isolated, pinned Windows Breeze experiment without changing Qwen."""
import argparse
import concurrent.futures
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path, PurePosixPath
import uuid
import zipfile

from model_files import atomic_json
from resumable import fetch_verified, matches

ROOT = Path(__file__).resolve().parent / "breeze"
SOURCES = json.loads((ROOT / "sources.json").read_text(encoding="utf-8"))
MODEL = ROOT / "models" / SOURCES["model"]["file"]
RUNTIME = ROOT / "runtime" / SOURCES["runtime"]["version"]


def state(stage, **details):
    atomic_json(ROOT / "setup-status.json", {"stage": stage,
                "updatedAt": datetime.now(timezone.utc).isoformat(),
                "qqConnected": False, **details})
    print(stage, flush=True)


def digest(file):
    with Path(file).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def extract_runtime(archive, target=RUNTIME):
    target = Path(target)
    if target.exists():
        manifest = json.loads((target / "install-manifest.json").read_text(encoding="utf-8"))
        if manifest.get("archiveSha256") != SOURCES["runtime"]["sha256"]:
            raise RuntimeError("Existing Breeze runtime has a different archive identity")
        for key, basename in (("cli", "breeze-cli.exe"), ("server", "breeze-server.exe")):
            name = manifest.get(key)
            if not isinstance(name, str) or Path(name).name != basename or name not in manifest.get("files", {}):
                raise RuntimeError("Existing Breeze runtime manifest is incomplete")
        for name, expected in manifest["files"].items():
            file = target / name
            if not file.resolve().is_relative_to(target.resolve()) or not file.is_file() or digest(file) != expected:
                raise RuntimeError("Existing Breeze runtime is incomplete or modified; preserve it and use a fresh runtime directory")
        return target / manifest["cli"]
    stage = target.with_name(target.name + ".extract-" + uuid.uuid4().hex[:8])
    stage.mkdir(parents=True)
    with zipfile.ZipFile(archive) as package:
        for member in package.infolist():
            name = member.filename
            if (PurePosixPath(name).is_absolute() or "\\" in name or ":" in name
                    or ".." in PurePosixPath(name).parts
                    or not (stage / name).resolve().is_relative_to(stage.resolve())):
                raise RuntimeError("Unsafe path in Breeze runtime archive")
        if package.testzip() is not None:
            raise RuntimeError("Breeze runtime ZIP integrity check failed")
        package.extractall(stage)
    cli = list(stage.rglob("breeze-cli.exe"))
    server = list(stage.rglob("breeze-server.exe"))
    if len(cli) != 1 or len(server) != 1:
        raise RuntimeError("Breeze runtime archive must contain one CLI and one server")
    atomic_json(stage / "install-manifest.json", {
        "archiveSha256": SOURCES["runtime"]["sha256"],
        "cli": cli[0].relative_to(stage).as_posix(),
        "server": server[0].relative_to(stage).as_posix(),
        "files": {file.relative_to(stage).as_posix(): digest(file)
                  for file in stage.rglob("*") if file.is_file()},
    })
    stage.rename(target)
    return target / cli[0].relative_to(stage)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify-only", action="store_true", help="Only verify existing downloads and runtime")
    args = parser.parse_args()
    phase = "verifying" if args.verify_only else "downloading"
    try:
        state(phase, runtimeVersion=SOURCES["runtime"]["version"], modelRevision=SOURCES["model"]["revision"])
        archive = ROOT / "cache" / Path(SOURCES["runtime"]["url"]).name
        downloads = [(archive, SOURCES["runtime"]), (MODEL, SOURCES["model"])]
        if args.verify_only:
            for target, source in downloads:
                if not matches(target, source["size"], source["sha256"]):
                    raise RuntimeError("Missing or unverified file: " + target.name)
        else:
            def download(pair):
                target, source = pair
                fetch_verified(target, source["url"], source["size"], source["sha256"], request_bytes=4 * 1024 * 1024, workers=16)
            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                list(pool.map(download, downloads))
        phase = "preparing-runtime"
        state(phase)
        cli = extract_runtime(archive)
        with MODEL.open("rb") as stream:
            if stream.read(4) != b"GGUF":
                raise RuntimeError("Breeze model is not a GGUF file")
        state("ready", cli=str(cli), model=str(MODEL), auditoryReview="pending")
    except Exception as error:
        # Network exception text may contain redirected signed URLs.
        detail = str(error) if isinstance(error, (RuntimeError, ValueError)) else type(error).__name__
        state("failed", failedStage=phase, detail=detail)
        print(detail, flush=True)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
