"""Generate local Qwen3-TTS previews; never connects to QQ."""
import argparse
import json
import os
import random
import statistics
import time
import uuid
from pathlib import Path
from preflight import check_model
from model_files import atomic_json

ROOT = Path(__file__).resolve().parent
os.environ.setdefault("HF_HOME", str(ROOT / "cache"))
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")


def audio_stats(samples, rate):
    import numbers
    import numpy as np
    samples = np.asarray(samples)
    if not isinstance(rate, numbers.Integral) or rate <= 0:
        raise RuntimeError("Generated audio has an invalid sample rate")
    if samples.ndim != 1 or not samples.size or not np.isfinite(samples).all():
        raise RuntimeError("Generated audio must be non-empty, finite and mono")
    peak = float(np.max(np.abs(samples)))
    if peak < 1e-5:
        raise RuntimeError("Generated audio is silent")
    return {"sampleRate": int(rate), "durationSeconds": round(len(samples) / rate, 3),
            "peak": peak, "rms": float(np.sqrt(np.mean(samples.astype(float) ** 2))),
            "clippedSamples": int(np.count_nonzero(np.abs(samples) >= 32767 / 32768))}


def summarize(records, load_seconds, expected_runs=None):
    # Exclude the first inference: it includes first-use GPU initialization.
    warm = [row for row in records if not row["firstInference"]]
    speakers = list(dict.fromkeys(row["speaker"] for row in records))
    expected_runs = len(records) if expected_runs is None else expected_runs
    return {"loadSeconds": round(load_seconds, 3), "runs": records,
            "expectedRuns": expected_runs, "complete": len(records) == expected_runs,
            "speakers": {speaker: {
                "warmRuns": len(rows := [row for row in warm if row["speaker"] == speaker]),
                "medianWarmGenerationSeconds": round(statistics.median(row["generationSeconds"] for row in rows), 3) if rows else None,
                "medianWarmRealTimeFactor": round(statistics.median(row["realTimeFactor"] for row in rows), 3) if rows else None,
            } for speaker in speakers},
            "auditoryReview": "pending", "qqConnected": False}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default=str(ROOT / "models" / "qwen3-tts-0.6b-customvoice"))
    parser.add_argument("--speaker", default="Vivian")
    parser.add_argument("--text", default="鱼片，你回来啦。今天过得怎么样？慢慢说，我在听呢。")
    parser.add_argument("--speakers", nargs="+", help="Compare voices in a single loaded model")
    parser.add_argument("--repeats", type=int, default=1, help="Repeat each voice 1-5 times, in alternating order")
    parser.add_argument("--seed", type=int, help="Reset the random seed before every generation")
    args = parser.parse_args()
    if not args.text.strip() or len(args.text) > 300:
        parser.error("Preview text must contain 1-300 characters")
    if not 1 <= args.repeats <= 5:
        parser.error("Repeats must be between 1 and 5")
    if args.seed is not None and not 0 <= args.seed < 2**32:
        parser.error("Seed must be between 0 and 4294967295")
    speakers = args.speakers or [args.speaker]
    if len(speakers) > 9 or len({speaker.casefold() for speaker in speakers}) != len(speakers):
        parser.error("Choose up to 9 distinct speakers")
    issues = check_model(args.model)
    if issues:
        parser.exit(1, "Model not ready:\n" + "\n".join(issues) + "\nRun env/python.exe download_model.py, then retry preview.bat.\n")
    import numpy as np
    import soundfile as sf
    import torch
    from qwen_tts import Qwen3TTSModel

    if not torch.cuda.is_available():
        raise RuntimeError("CUDA unavailable; check the isolated environment's PyTorch installation")
    started = time.perf_counter()
    torch.cuda.reset_peak_memory_stats()
    model = Qwen3TTSModel.from_pretrained(
        args.model, device_map="cuda:0", dtype=torch.bfloat16,
        attn_implementation="sdpa",
    )
    loaded = time.perf_counter()
    supported = model.get_supported_speakers()
    if supported and any(speaker.casefold() not in {s.casefold() for s in supported} for speaker in speakers):
        parser.error("Unsupported speaker; choose from " + ", ".join(supported))
    output = ROOT / "output"
    comparison = args.speakers is not None or args.repeats > 1
    if comparison:
        output /= "comparison-" + time.strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:8]
    output.mkdir(parents=True, exist_ok=True)
    records = []
    for repeat in range(args.repeats):
        for speaker in speakers:
            if args.seed is not None:
                random.seed(args.seed)
                np.random.seed(args.seed)
                torch.manual_seed(args.seed)
                torch.cuda.manual_seed_all(args.seed)
            torch.cuda.synchronize()
            torch.cuda.reset_peak_memory_stats()
            generation_started = time.perf_counter()
            with torch.inference_mode():
                wavs, rate = model.generate_custom_voice(
                    text=args.text, language="Chinese", speaker=speaker,
                    max_new_tokens=1024,
                )
            torch.cuda.synchronize()
            elapsed = time.perf_counter() - generation_started
            samples = np.asarray(wavs[0])
            stats = audio_stats(samples, rate)
            name = time.strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:8]
            audio = output / (name + ".wav")
            sf.write(audio, samples, rate, subtype="PCM_16")
            metadata = {
                "model": args.model, "speaker": speaker, "text": args.text,
                "audio": str(audio), **stats,
                "runIndex": len(records) + 1, "repeat": repeat + 1, "seed": args.seed,
                "firstInference": not records, "modelReused": bool(records),
                "loadSeconds": round(loaded - started, 3) if not records else 0,
                "generationSeconds": round(elapsed, 3),
                "realTimeFactor": round(elapsed / (len(samples) / rate), 3),
                "peakAllocatedGB": round(torch.cuda.max_memory_allocated() / 1024**3, 3),
                "peakReservedGB": round(torch.cuda.max_memory_reserved() / 1024**3, 3),
                "auditoryReview": "pending", "qqConnected": False,
            }
            atomic_json(output / (name + ".json"), metadata)
            records.append(metadata)
            if comparison:
                atomic_json(output / "summary.json", summarize(records, loaded - started, len(speakers) * args.repeats))
            print(json.dumps(metadata, ensure_ascii=False), flush=True)
    if comparison:
        print("Comparison results: " + str(output / "summary.json"), flush=True)


if __name__ == "__main__":
    main()
