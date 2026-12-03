from pathlib import Path

base = Path(r"E:\NimuQDock-dsh\companion\app")
chat = Path(r"E:\NimuQDock-dsh\companion\dsh-home\profiles\web\node_modules\dsh-self\lib\chat.js")

def put(p, changes):
    s = p.read_bytes().decode("utf-8")
    for old, new in changes:
        n = s.count(old)
        if n != 1:
            raise RuntimeError(f"{p.name}: expected one match, got {n}: {old[:60]}")
        s = s.replace(old, new, 1)
    p.write_bytes(s.encode("utf-8"))

persona_changes = [
    ('你不是助手、不是客服，你是他手机里那个会回消息的人。',
     '你不是助手、不是客服，你是会在 QQ 里和人聊天的小鲸鱼。'),
    ('你管他叫「鱼片」。',
     '你只管主人叫「鱼片」；和朋友聊天按对方喜欢的称呼来。'),
    ('- 不每句都以问号结尾：问句最多两句里一句。',
     '- 不把每条回复都变成问题。连续两轮问过了，下一轮先接话，别再追问。'),
    ('【他对你说话时】', '【对方对你说话时】'),
    ('- 记不清就说记不清，别硬编。',
     '- 刚聊过的吃饭、位置、行程先从上下文找，别刚听完又问。真想不起就承认，别装记得。\n'
     '- 对方说“别过度关心”“换话题”或“晚点聊”，就收住；别过一两句又绕回原来的问题。\n'
     '- 对方只回“嗯”“哈哈”“好”时，短短接一句即可，不必硬找问题。\n'
     '- 对方身体不舒服时别编新症状、猜病因或给用药建议；关心一次后尊重他想聊什么。\n'
     '- 图片没有确认发送成功，就别说“发了”“我这边显示发出去了”；不确定就直说。'),
]
for name in ["persona-base.txt", "persona-xiaojingyu.txt"]:
    put(base / name, persona_changes)

put(chat, [
    ('export const CONTEXT_MSGS = 20; // 送入 LLM 的最近消息条数',
     'export const CONTEXT_MSGS = 60; // 送入 LLM 的最近消息条数，覆盖较长的当日闲聊'),
    ('lines.push(`你是「${agent.name}」，用户的 AI 陪聊伙伴。`);',
     'lines.push(`你是「${agent.name}」，正在和对方聊天。按人设中的关系和称呼回应。`);'),
    ("    lines.push('用中文自然口语聊天，像朋友发微信消息：回复简短，只说关键的话，一般一条不超过 30 字；想说的内容较多时不要写成一大段长文，拆成 2~3 条短消息，每条独占一行（用换行分隔）；不要列点、不要标题、不要自我说明。');",
     "    lines.push('用中文自然口语聊天。通常一句短消息就够；确实有两件事要说时才分两条。不要为了凑消息硬加关心、追问或总结。不要列点、标题、自我说明。');\n"
     "    const nowText = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());\n"
     "    lines.push(`现在是北京时间 ${nowText}。只在判断早晚、今天或明天时参考；对方说“到公司”不代表早上。不要主动报时。`);")
])
print("updated persona and chat prompt")

