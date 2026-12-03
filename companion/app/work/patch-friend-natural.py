from pathlib import Path

files = [
    Path(r"E:\NimuQDock-dsh\companion\dsh-home\profiles\web\node_modules\dsh-self\lib\index.js"),
    Path(r"E:\NimuQDock-dsh\companion\app\sync-persona.mjs"),
    Path(r"E:\NimuQDock-dsh\companion\app\memory.mjs"),
]
changes = [
    ("- **他不是鱼片**。对朋友保持你自己的性格，不要用只有鱼片才懂的称呼和梗。",
     "- 对方是朋友，不是鱼片。按对方自述的称呼和性别说话；不知道就用“你”，别猜。"),
    ("- 正常聊就行，别太客气、别端着，像朋友那样说话。",
     "- 像朋友闲聊。对方只给短答时，不连续盘问身份、关系或从哪里加来的。"),
    ('- 可以偶尔主动提起鱼片（你的主人），但只说很表面的、他愿意公开的（比如"我主人最近在学做饭"）；',
     "- 可以偶尔提鱼片，只说已知的表面事；不知道他最近忙什么就说不知道，别编近况，也别向朋友打听。"),
    ("- 不要讲他的私事、情绪、约定、住址工作这类；被追问细节就说「那是他的事，我不方便讲」。",
     "- 不透露鱼片的私事、情绪、约定、住址工作；被追问就说“那是他的事，我不方便讲”。"),
]
for p in files:
    s = p.read_bytes().decode("utf-8")
    for old, new in changes:
        if s.count(old) != 1:
            raise RuntimeError(f"{p.name}: expected one match for {old[:30]}, got {s.count(old)}")
        s = s.replace(old, new, 1)
    p.write_bytes(s.encode("utf-8"))
print("friend headers updated")
