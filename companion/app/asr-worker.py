"""Project-owned, local-only JSONL worker. Never starts the tool's MCP server."""
from __future__ import annotations

import argparse
import hashlib
import importlib.metadata
import importlib.util
import json
import math
import os
from pathlib import Path
import socket
import subprocess
import sys
import time

if os.environ.get("NIMU_ASR_TRACE") == "1":
    import faulthandler
    faulthandler.dump_traceback_later(10, repeat=True)

VERSION = "sensevoice-adapter-20261130a"
MAX_SECONDS = 60
MAX_BYTES = 15 * 1024 * 1024


class Rejected(Exception):
    def __init__(self, code):
        self.code = code


def emit(value):
    print(json.dumps(value, ensure_ascii=False, allow_nan=False), flush=True)


def digest(file):
    h = hashlib.sha256()
    with file.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def local_file(value):
    if not isinstance(value, str) or not value or value.startswith(("\\\\", "//")):
        raise Rejected("invalid-path")
    candidate = Path(value)
    if not candidate.is_absolute() or ":" in str(candidate)[2:]:
        raise Rejected("invalid-path")
    resolved = candidate.resolve()
    if str(resolved).startswith(("\\\\", "//")) or not resolved.is_file():
        raise Rejected("file-missing")
    return resolved


def memory():
    if os.name != "nt":
        return {}
    import ctypes
    from ctypes import wintypes

    class Counters(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
            (name, ctypes.c_size_t) for name in ("PeakWorkingSetSize", "WorkingSetSize",
            "QuotaPeakPagedPoolUsage", "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage",
            "QuotaNonPagedPoolUsage", "PagefileUsage", "PeakPagefileUsage")]

    counters = Counters()
    counters.cb = ctypes.sizeof(counters)
    ctypes.windll.kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    ctypes.windll.psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE,
        ctypes.POINTER(Counters), wintypes.DWORD]
    if ctypes.windll.psapi.GetProcessMemoryInfo(ctypes.windll.kernel32.GetCurrentProcess(),
                                             ctypes.byref(counters), counters.cb):
        return {"workingSetBytes": counters.WorkingSetSize,
                "peakWorkingSetBytes": counters.PeakWorkingSetSize}
    return {}


def load(root, manifest_path):
    started = time.monotonic()
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if manifest.get("schemaVersion") != 1 or manifest.get("adapterVersion") != VERSION:
        raise Rejected("incompatible-tool")
    expected_files = {"server.py", "models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17/model.int8.onnx",
        "models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17/tokens.txt"}
    if set(manifest.get("files", {})) != expected_files:
        raise Rejected("incompatible-tool")
    if sys.version.split()[0] != manifest.get("pythonVersion"):
        raise Rejected("incompatible-environment")
    for name, expected in manifest["packages"].items():
        if importlib.metadata.version(name) != expected:
            raise Rejected("incompatible-environment")
    for relative, expected in manifest["files"].items():
        file = root / relative
        if not file.is_file():
            raise Rejected("model-missing" if relative.startswith("models/") else "tool-missing")
        if digest(file) != expected:
            raise Rejected("integrity-mismatch")
    # Prevent Python imports/inference from opening network connections. FFmpeg has
    # its own explicit local protocol allowlist below. No download helper is used.
    def no_network(*args, **kwargs):
        raise Rejected("network-disabled")
    socket.socket.connect = no_network
    socket.socket.connect_ex = no_network
    socket.create_connection = no_network
    socket.getaddrinfo = no_network
    spec = importlib.util.spec_from_file_location("nimu_local_audio", root / "server.py")
    tool = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tool)
    decoder = Path(tool.imageio_ffmpeg.get_ffmpeg_exe()).resolve()
    if digest(decoder) != manifest["decoderSha256"]:
        raise Rejected("integrity-mismatch")
    tool.recognizer()
    return tool, decoder, round((time.monotonic() - started) * 1000)


def transcribe(tool, decoder, request):
    file = local_file(request.get("path"))
    if file.stat().st_size > MAX_BYTES:
        raise Rejected("audio-too-large")
    limit = request.get("maxSeconds", MAX_SECONDS)
    if isinstance(limit, bool) or not isinstance(limit, (int, float)) or not math.isfinite(limit) or not 0.25 <= limit <= MAX_SECONDS:
        raise Rejected("invalid-duration")
    # Read only a bounded prefix, including one extra tenth-second to detect an
    # oversized recording BEFORE running recognition. Never accept a truncated one.
    command = [str(decoder), "-nostdin", "-hide_banner", "-loglevel", "error",
        "-protocol_whitelist", "file,pipe", "-i", str(file), "-t", str(limit + 0.1),
        "-vn", "-ac", "1", "-ar", str(tool.RATE), "-f", "f32le", "pipe:1"]
    try:
        decoded = subprocess.run(command, capture_output=True, timeout=12,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except subprocess.TimeoutExpired:
        raise Rejected("decode-timeout") from None
    if decoded.returncode:
        raise Rejected("decode-failed")
    samples = tool.np.frombuffer(decoded.stdout, dtype="<f4").copy()
    if samples.size > round(limit * tool.RATE):
        raise Rejected("audio-too-long")
    if samples.size < tool.RATE // 4:
        raise Rejected("audio-too-short")
    if not tool.np.isfinite(samples).all():
        raise Rejected("decode-failed")
    # A narrow signal-quality guard, not a speech detector or confidence score.
    # SenseVoice can hallucinate a syllable from stationary broadband noise.
    frames = samples[:len(samples) // 400 * 400].reshape(-1, 400)
    energy = tool.np.sqrt(tool.np.mean(frames ** 2, axis=1))
    power = tool.np.abs(tool.np.fft.rfft(frames * tool.np.hanning(400), axis=1))[:, 1:] ** 2 + 1e-15
    flatness = tool.np.exp(tool.np.mean(tool.np.log(power), axis=1)) / tool.np.mean(power, axis=1)
    noise_like = float(tool.np.mean(energy)) > 0.001 and float(tool.np.median(flatness)) > 0.45 and float(
        tool.np.std(energy) / (tool.np.mean(energy) + 1e-12)) < 0.1
    duration = round(len(samples) / tool.RATE, 3)
    if noise_like:
        return {"text": "", "duration": duration, "hasMoreAudio": False,
            "segments": [{"text": "", "language": None, "audioEvent": None, "start": 0, "end": duration}],
            "status": "unintelligible", "inputQuality": "noise-like", "audioUploaded": False}
    ranges = []
    for begin in range(0, len(samples), tool.RATE * 20):
        end = min(begin + tool.RATE * 20, len(samples))
        if end - begin < tool.RATE // 4 and ranges:
            ranges[-1] = (ranges[-1][0], end)
        else:
            ranges.append((begin, end))
    segments = []
    for begin, end in ranges:
        item = tool.speech_segment(samples[begin:end])
        # No emotion, pitch, raw model tags, path, account IDs or fabricated scores.
        segments.append({"text": item["text"], "language": item["language"],
            "audioEvent": item["audio_event"], "start": round(begin / tool.RATE, 3),
            "end": round(end / tool.RATE, 3)})
    text = " ".join(s["text"] for s in segments if s["text"]).strip()
    return {"text": text, "duration": duration,
        "hasMoreAudio": False, "segments": segments, "status": "transcribed" if text else "no-speech",
        "inputQuality": "not-assessed", "audioUploaded": False}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", required=True)
    parser.add_argument("--manifest", required=True)
    args = parser.parse_args()
    try:
        tool, decoder, load_ms = load(Path(args.root).resolve(), Path(args.manifest))
        emit({"type": "ready", "version": VERSION, "loadMs": load_ms,
            "dependenciesVerified": True, "modelLoadVerified": True, "decoderVerified": True,
            "networkDisabled": True, **memory()})
    except Exception as error:
        emit({"type": "fatal", "code": error.code if isinstance(error, Rejected)
              else "environment-unavailable"})
        return 1
    for line in sys.stdin:
        request = {}
        try:
            if len(line) > 16384:
                raise Rejected("invalid-request")
            request = json.loads(line)
            if not isinstance(request, dict) or not isinstance(request.get("id"), str):
                raise Rejected("invalid-request")
            started = time.monotonic()
            value = transcribe(tool, decoder, request)
            emit({"type": "result", "id": request["id"], "value": value,
                "processingMs": round((time.monotonic() - started) * 1000), **memory()})
        except Exception as error:
            emit({"type": "error", "id": request.get("id") if isinstance(request, dict) else None,
                "code": error.code if isinstance(error, Rejected) else "recognition-failed"})
    return 0


if __name__ == "__main__":
    sys.exit(main())
