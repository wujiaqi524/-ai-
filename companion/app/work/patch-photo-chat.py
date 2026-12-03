from pathlib import Path

base = Path(r"E:\NimuQDock-dsh\companion\app")
p = Path(r"E:\NimuQDock-dsh\companion\dsh-home\profiles\web\node_modules\dsh-self\lib\index.js")
s = p.read_bytes().decode("utf-8")
start = s.index("    function qqHandle(")
end = s.index("    /** QQ 登录探测循环", start)
q = s[start:end]

old = "            const wantSelfie = evt.messageType === 'private' && /自拍|发张照片|发个照片|看看你|你长什么样|拍一张/.test(evt.text);"
new = """            const photoRequest = /自拍|发张照片|发个照片|发图片|发图|再发一张|换一张|看看你|想看你|你长什么样|拍一张/u;
            const recentPhotoRequest = (chatHists.get(`qq:${evt.userId}`) ?? []).slice(-8).some((m) =>
                m.role === 'user' && photoRequest.test(m.content) && Date.now() - Number(m.ts ?? 0) < 5 * 60_000);
            const wantSelfie = evt.messageType === 'private' && voiceOwner
                && (photoRequest.test(evt.text) || (recentPhotoRequest && /^(?:发呀|发啊|发吧|发|看不到|没看到|没发)$/u.test(evt.text.trim())));"""
assert q.count(old) == 1
q = q.replace(old, new, 1)

line_start = q.index("            const startTurn = () => burstMerge(")
line_end = q.index("\n", line_start)
new_line = """            const startTurn = (photoOk = false) => burstMerge(`qq:${acc.id}:${target}`,
                wantSelfie
                    ? `${photoOk ? '（系统：图片发送成功。自然接一句，不要解释图库。）' : '（系统：图片发送失败。不要说已发送，也别让对方刷新；如实说这次没发出去。）'}\\n${evt.text}`
                    : evt.text, (merged) => {"""
q = q[:line_start] + new_line + q[line_end:]

old = """            if (wantSelfie) {
                fetch('http://127.0.0.1:9528/selfie', { signal: AbortSignal.timeout(90000) })
                    .catch(() => { })
                    .finally(() => startTurn());
            }
            else {
                startTurn();
            }"""
new = """            if (wantSelfie) {
                fetch('http://127.0.0.1:9528/selfie', { signal: AbortSignal.timeout(90000) })
                    .then(async (r) => {
                        const body = await r.json().catch(() => ({}));
                        return r.ok && body.ok === true;
                    })
                    .then((ok) => startTurn(ok))
                    .catch((e) => {
                        console.log('[self] qq photo send failed:', e?.message);
                        startTurn(false);
                    });
            }
            else {
                startTurn();
            }"""
assert q.count(old) == 1
q = q.replace(old, new, 1)
s = s[:start] + q + s[end:]
p.write_bytes(s.encode("utf-8"))

for name in ["persona-base.txt", "persona-xiaojingyu.txt"]:
    f = base / name
    t = f.read_bytes().decode("utf-8")
    old = '- 系统会先把图发出去，你后面只要说一句配合的话（比如"刚拍的 别嫌糊"）。'
    new = '- 只有系统明确提示“图片发送成功”，才说一句配合的话；如果提示失败，就坦白这次没发出去。'
    assert t.count(old) == 1
    f.write_bytes(t.replace(old, new, 1).encode("utf-8"))
print("photo response patched")

