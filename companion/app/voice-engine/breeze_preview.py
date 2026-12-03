"""Local Breeze preview only: no cloud calls, QQ sends or background service."""
import argparse
import hashlib
import json
import re
import subprocess
import time
import uuid

from breeze_setup import ROOT, SOURCES, MODEL, RUNTIME, extract_runtime, state
from model_files import atomic_json
from preview import audio_stats
from resumable import matches
from voice_limits import MAX_NEW_TOKENS, require_below_frame_cap

DEFAULT_TEXT = "鱼片，你回来啦？我刚还在想，你今天过得咋样呢。"
DEFAULT_INSTRUCTION = "成年女声，温暖轻柔。像给熟悉的朋友随手发一条语音，放松带笑，随口聊天，语速有快有慢，词句自然连起来，句尾轻轻收住。不要朗读、主持或一字一顿的语气。"
CHAT_INSTRUCTION = ""
DEFAULT_SEED = 42  # Naturalness audition A, explicitly selected by the user.
DELIVERIES = {
    "chat": {"label": "日常聊天", "instruction": CHAT_INSTRUCTION},
    "playful": {"label": "轻松打趣", "instruction": "像跟很熟的朋友轻松打趣，带一点自然的笑意，短句轻快，语气随意。不要夸张表演、刻意卖萌或念稿。"},
    "caring": {"label": "温柔关心", "instruction": "像在身边关心熟悉的朋友，轻声放松，语速稍缓，句尾自然落下。不要训话、刻意煽情或逐字朗读。"},
}
PRESETS = json.loads((ROOT / "voice-presets.json").read_text(encoding="utf-8"))
PRESET_NAMES = {**{key: key for key in PRESETS}, **{value["label"]: key for key, value in PRESETS.items()}, "少女": "shaonv"}
VOICES = ROOT / "voices"


def resolve_voice(name=None):
    using_default = name is None
    selection = json.loads((ROOT / "voice-selection.json").read_text(encoding="utf-8"))
    profile_file = ROOT.parent.parent / 'voice-profile.json'
    profile = json.loads(profile_file.read_text(encoding='utf-8')) if profile_file.exists() else {}
    library = profile.get('schemaVersion') == 2
    if name is None:
        name = profile.get('voice', {}).get('id') if library else selection.get("defaultVoice")
    if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", name):
        raise ValueError("尚未选择固定音色。请先保存参考声音，再使用 --voice 名称；文字设计实验须显式加 --design。")
    file = VOICES / (name + ".breeze")
    if not file.is_file():
        raise ValueError(f"固定音色不存在：{name}。已停止，不会自动换成文字设计声音。")
    with file.open("rb") as stream:
        if stream.read(4) != b"BRZV":
            raise ValueError("固定音色文件格式不正确")
        stream.seek(0)
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    expected = selection.get("defaultVoiceSha256") if name == selection.get("defaultVoice") else None
    if library:
        entry = next((voice for voice in profile.get('voices', []) if voice.get('id') == name), None)
        if not entry and using_default:
            raise ValueError('音色未登记在当前目录中')
        expected = entry.get('sha256') if entry else None
    if expected and digest != expected:
        raise ValueError("默认音色文件与确认时不同，已停止。请恢复原音色或重新试听确认。")
    return {"id": name, "sha256": digest}


def prepare_runtime():
    if not matches(MODEL, SOURCES["model"]["size"], SOURCES["model"]["sha256"]):
        raise RuntimeError("Breeze model missing or unverified. Run env/python.exe breeze_setup.py first. Qwen remains available.")
    # Installed files are verified against the pinned extraction manifest. The
    # downloaded archive is a removable cache, not a runtime dependency.
    if RUNTIME.exists():
        return extract_runtime(None)
    archive = ROOT / "cache" / SOURCES["runtime"]["url"].rsplit("/", 1)[1]
    if not matches(archive, SOURCES["runtime"]["size"], SOURCES["runtime"]["sha256"]):
        raise RuntimeError("Breeze runtime archive missing or unverified. Run env/python.exe breeze_setup.py first.")
    return extract_runtime(archive)


def command(cli, output, text, instruction, seed, voice=None):
    args = [str(cli), str(MODEL), "--text", text, "--instruction", instruction,
            "--cfg-scale", "1", "--seed", str(seed), "--max-new", str(MAX_NEW_TOKENS),
            "--output", str(output), "--timings"]
    if voice:
        args.extend(["--voice", voice["id"], "--voices-dir", str(VOICES)])
    return args


def timings(log):
    result = {}
    first = re.search(r"time to first audio\s+([\d.]+)\s*ms", log)
    if first:
        result["engineFirstAudioMs"] = float(first[1])
    for label, value in re.findall(r"^\s*(reference encode|prompt build|backbone prefill|first vocoder|backbone decode|depth decode|vocoder)\s+([\d.]+)\s*ms", log, re.MULTILINE):
        result[label.replace(" ", "_") + "Ms"] = float(value)
    return result


def check_cancelled(cancel_file):
    if cancel_file is not None and cancel_file.exists():
        raise InterruptedError("语音生成已取消")


def run_cli(args, timeout, log_path, cancel_file=None):
    check_cancelled(cancel_file)
    started = time.perf_counter()
    # Write directly to disk so loading/compilation progress survives a killed wrapper.
    with log_path.open("wb") as stream:
        process = subprocess.Popen(args, stdout=stream, stderr=subprocess.STDOUT, cwd=ROOT)
        try:
            while process.poll() is None:
                check_cancelled(cancel_file)
                remaining = timeout - (time.perf_counter() - started)
                if remaining <= 0:
                    raise subprocess.TimeoutExpired(args, timeout)
                try:
                    process.wait(timeout=min(remaining, .1))
                except subprocess.TimeoutExpired:
                    pass
            check_cancelled(cancel_file)
        except (subprocess.TimeoutExpired, InterruptedError) as error:
            process.kill()
            process.wait()
            if isinstance(error, InterruptedError):
                raise
            raise RuntimeError(f"Breeze preview timed out after {timeout} seconds; see {log_path.name}") from None
    log = log_path.read_text(encoding="utf-8", errors="replace")
    if process.returncode != 0:
        raise RuntimeError(f"Breeze CLI exited with {process.returncode}; see {log_path.name}")
    return time.perf_counter() - started, log


def generate_preview(cli, audio, text, instruction, seed=DEFAULT_SEED, timeout=300, run_index=1, preset=None, voice=None, delivery=None, cancel_file=None):
    import soundfile as sf
    if voice and resolve_voice(voice["id"]) != voice:
        raise ValueError("固定音色文件已改变，请重新选择后再生成")
    elapsed, log = run_cli(command(cli, audio, text, instruction, seed, voice), timeout, audio.with_suffix(".log"), cancel_file)
    samples, rate = sf.read(audio)
    require_below_frame_cap(len(samples), rate)
    stats = audio_stats(samples, rate)
    backend = re.search(r"backend:\s*([^,\r\n]+)", log)
    record = {"engine": "breeze-cpp", "runtimeVersion": SOURCES["runtime"]["version"],
              "modelRevision": SOURCES["model"]["revision"], "quantization": "Q8_0",
              "text": text, "instruction": instruction, "seed": seed,
              "voiceMode": "saved-reference" if voice else "text-design", "savedVoice": voice,
              "delivery": delivery,
              "audio": str(audio), **stats, **timings(log), "runIndex": run_index,
              "backend": backend[1].strip() if backend else "unreported",
              "processSeconds": round(elapsed, 3),
              "processRealTimeFactor": round(elapsed / (len(samples) / rate), 3),
              "modelReused": False, "auditoryReview": "pending", "qqConnected": False}
    if preset:
        record.update(preset=preset, presetLabel=PRESETS[preset]["label"])
        if "referenceCandidate" in PRESETS[preset]:
            record.update(styleReferenceCandidate=PRESETS[preset]["referenceCandidate"], referenceUse="style-design-only")
    atomic_json(audio.with_suffix(".json"), record)
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--text", default=DEFAULT_TEXT)
    voice = parser.add_mutually_exclusive_group()
    voice.add_argument("--instruction", help="Custom voice description")
    voice.add_argument("--preset", choices=PRESET_NAMES, help="Configured voice style (Chinese labels also accepted)")
    voice.add_argument("--voice", help="Saved fixed voice ID")
    parser.add_argument("--design", action="store_true", help="Explicitly allow experimental text voice design")
    parser.add_argument("--delivery", choices=DELIVERIES, default="chat", help="Speaking delivery; keeps the saved voice")
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED)
    parser.add_argument("--repeats", type=int, default=1)
    parser.add_argument("--timeout", type=int, default=300)
    args = parser.parse_args()
    if args.design and args.voice:
        parser.error("--design cannot be combined with --voice")
    if args.design and args.delivery != "chat":
        parser.error("--delivery applies to saved voices; do not combine it with --design")
    if not args.design and (args.preset or args.instruction is not None):
        parser.error("文字设计会改变音色；实验时请显式加 --design")
    try:
        saved_voice = None if args.design else resolve_voice(args.voice)
    except ValueError as error:
        parser.error(str(error))
    preset = PRESET_NAMES[args.preset] if args.preset else None
    instruction = PRESETS[preset]["instruction"] if preset else (args.instruction if args.instruction is not None else DEFAULT_INSTRUCTION)
    if saved_voice:
        instruction = DELIVERIES[args.delivery]["instruction"]
    if not args.text.strip() or len(args.text) > 300:
        parser.error("Preview text must contain 1-300 characters")
    if (not instruction.strip() and saved_voice is None) or len(instruction) > 500:
        parser.error("Design instruction must contain 1-500 characters; saved voices may use an empty instruction")
    if not 0 <= args.seed < 2**32 or not 1 <= args.repeats <= 3 or not 1 <= args.timeout <= 600:
        parser.error("Use a uint32 seed, 1-3 repeats and a timeout of 1-600 seconds")
    try:
        cli = prepare_runtime()
    except RuntimeError as error:
        parser.exit(1, str(error) + "\n")
    output = ROOT / "output" / (time.strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:8])
    output.mkdir(parents=True)
    records = []
    phase = "generating-preview"
    try:
        state(phase, output=str(output))
        for index in range(args.repeats):
            audio = output / f"sample-{index + 1}.wav"
            record = generate_preview(cli, audio, args.text, instruction, args.seed, args.timeout, index + 1, preset, saved_voice,
                                      args.delivery if saved_voice else None)
            records.append(record)
            atomic_json(output / "summary.json", {"complete": len(records) == args.repeats,
                        "expectedRuns": args.repeats, "runs": records,
                        "note": "Each run starts a new CLI; process time includes model loading. Engine first audio excludes process startup.",
                        "auditoryReview": "pending", "qqConnected": False})
            print(json.dumps(record, ensure_ascii=False), flush=True)
        state("preview-generated", output=str(output), auditoryReview="pending")
        from breeze_catalog import refresh_catalog
        refresh_catalog()
    except Exception as error:
        state("failed", failedStage=phase, output=str(output), detail=str(error))
        print(str(error), flush=True)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
