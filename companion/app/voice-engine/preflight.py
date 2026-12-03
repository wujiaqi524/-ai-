"""Read-only local readiness checks. Never downloads, installs or sends messages."""
import argparse
import importlib.metadata
import json
import shutil
import sys
from pathlib import Path

from model_files import DEST, model_issues


def check_model(model):
    try:
        return model_issues(model)
    except (OSError, ValueError, TypeError, AttributeError) as error:
        return [f"Model inventory unavailable or invalid ({type(error).__name__}); run env/python.exe download_model.py"]


def inspect(model=DEST):
    issues, warnings, versions = [], [], {}
    for package in ("torch", "torchaudio", "qwen-tts", "numpy", "soundfile"):
        try:
            versions[package] = importlib.metadata.version(package)
        except importlib.metadata.PackageNotFoundError:
            issues.append(f"Dependency missing: {package}; install requirements.txt in this environment")
    device = None
    try:
        import torch
        if torch.cuda.is_available():
            device = torch.cuda.get_device_name(0)
        else:
            issues.append("CUDA unavailable; check the isolated environment's PyTorch installation")
    except Exception as error:
        issues.append(f"PyTorch runtime failed ({type(error).__name__})")
    issues.extend(check_model(model))
    output = Path(__file__).resolve().parent / "output"
    if output.exists() and not output.is_dir():
        issues.append("Output path exists but is not a directory")
    if shutil.which("sox") is None:
        warnings.append("SoX is not on PATH; its effect on generation still needs an actual preview test")
    return {"ready": not issues, "python": sys.executable, "versions": versions,
            "device": device, "model": str(model), "output": str(output),
            "issues": issues, "warnings": warnings, "qqConnected": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", default=str(DEST))
    args = parser.parse_args()
    result = inspect(args.model)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["ready"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
