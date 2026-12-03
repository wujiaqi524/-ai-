"""Generate two texts with the same saved voice for local listening."""
import argparse
import json
import time
import uuid

from breeze_preview import ROOT, DEFAULT_TEXT, DEFAULT_SEED, DELIVERIES, prepare_runtime, generate_preview, resolve_voice, state
from model_files import atomic_json

TEXTS = [DEFAULT_TEXT, "欸，你刚刚在忙啥呀？我这边刚闲下来，正好想跟你聊会儿。"]
DELIVERY_TEXTS = {
    "chat": "我刚泡好一杯茶，正想歇会儿呢。你今天有没有遇到什么好玩的事呀？",
    "playful": "哎呀，你可算来啦。我还以为你偷偷跑去吃好吃的，都忘了叫上我呢。",
    "caring": "今天忙了一天，累了吧？先坐下来歇会儿，慢慢说，我在听呢。",
}
EXPRESSION_TEXTS = [
    ("呀 · 亲近问候", "你回来啦，今天过得怎么样呀？"),
    ("啊 · 恍然明白", "原来是这样啊，我刚才还以为你在说另一件事呢。"),
    ("耶 · 小小开心", "耶，终于弄好啦！刚才那一下还真有点小紧张呢。"),
    ("哦 · 自然接话", "哦，懂啦。你说的是这个呀，那我们先试试看。"),
    ("嗯～ · 温柔倾听", "嗯～我在听呢，你不用着急，慢慢说就好。"),
    ("混合 · 轻松聊天", "好呀，那就这么说定啦。等你忙完，我们再接着聊哦。"),
    ("欸 · 轻松打趣", "欸，你也喜欢这个？那我们还挺有默契的嘛。"),
    ("咦 · 自然疑惑", "咦，怎么和刚才不一样了？我再仔细看看。"),
    ("哇 · 小小惊喜", "哇，这个看起来不错诶！比我想的还要好。"),
    ("唔 · 边想边说", "唔，让我想想。要不先从简单的开始，好不好？"),
]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--voice", help="Saved fixed voice ID; defaults to defaultVoice")
    parser.add_argument("--suite", choices=("consistency", "delivery", "expression"), default="consistency")
    args = parser.parse_args()
    try:
        voice = resolve_voice(args.voice)
    except ValueError as error:
        parser.error(str(error))
    cli = prepare_runtime()
    output = ROOT / "output" / ("fixed-voice-" + time.strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:8])
    output.mkdir(parents=True)
    records = []
    if args.suite == "expression":
        cases = [("chat", label, text) for label, text in EXPRESSION_TEXTS]
    elif args.suite == "delivery":
        cases = [(delivery, DELIVERIES[delivery]["label"], text) for delivery, text in DELIVERY_TEXTS.items()]
    else:
        cases = [("chat", f"一致性试听 {index}", text) for index, text in enumerate(TEXTS, 1)]
    expected = len(cases)
    state("generating-fixed-voice-previews", output=str(output))
    try:
        for index, (delivery, label, text) in enumerate(cases, 1):
            audio = output / f"{voice['id']}-{index}.wav"
            record = generate_preview(cli, audio, text,
                                      DELIVERIES[delivery]["instruction"], run_index=index, voice=voice, delivery=delivery)
            record = {**record, "auditionLabel": label}
            atomic_json(audio.with_suffix(".json"), record)
            records.append(record)
            atomic_json(output / "summary.json", {"complete": len(records) == expected,
                        "expectedRuns": expected, "runs": records, "seed": DEFAULT_SEED, "savedVoice": voice,
                        "suite": args.suite,
                        "textConsistencyReview": "pending", "auditoryReview": "pending", "qqConnected": False})
            print(json.dumps(record, ensure_ascii=False), flush=True)
        state("fixed-voice-previews-generated", output=str(output), auditoryReview="pending")
        from breeze_catalog import refresh_catalog
        refresh_catalog()
    except Exception as error:
        state("failed", failedStage="generating-fixed-voice-previews", output=str(output), detail=str(error))
        print(str(error), flush=True)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
