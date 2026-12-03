from pathlib import Path

base = Path(r"E:\NimuQDock-dsh\companion\app")
selfie = base / "selfie.mjs"
plugin = Path(r"E:\NimuQDock-dsh\companion\dsh-home\profiles\web\node_modules\dsh-self\lib\index.js")

def one(s, old, new, label):
    n = s.count(old)
    if n != 1:
        raise RuntimeError(f"{label}: expected one match, got {n}: {old[:70]}")
    return s.replace(old, new, 1)

s = selfie.read_bytes().decode("utf-8")
s = one(s, 'const LOG = path.join(ROOT, "logs", "selfie.log");',
        'const LOG = path.join(ROOT, "logs", "selfie.log");\nconst USERS_FILE = path.join(ROOT, "users.json");', "selfie users")
s = one(s, 'async function sendSelfie(scene) {',
        'async function sendSelfie(scene, recipient = TO) {', "selfie function")
s = one(s, '      user_id: TO,',
        '      user_id: Number(recipient),', "selfie recipient")
old = 'http.createServer(async (req, res) => {\n  const u = new URL(req.url ?? "/", "http://127.0.0.1");\n  if (!u.pathname.startsWith("/selfie")) { res.writeHead(404); res.end("no"); return; }\n  const scene = u.searchParams.get("scene") || SCENES[Math.floor(Math.random() * SCENES.length)];\n  try {\n    const out = await sendSelfie(scene);'
new = '''function allowedRecipient(uid) {
  try {
    const cfg = JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
    const role = uid === String(cfg.owner ?? "") ? "admin" : (cfg.roles?.[uid] ?? cfg.defaultRole ?? "none");
    return role === "admin" || role === "user";
  } catch { return false; }
}

http.createServer(async (req, res) => {
  const u = new URL(req.url ?? "/", "http://127.0.0.1");
  if (u.pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, recipientRouting: true }));
    return;
  }
  if (u.pathname !== "/selfie") { res.writeHead(404); res.end("no"); return; }
  const recipient = String(u.searchParams.get("to") || TO);
  if (!/^\\d{5,15}$/.test(recipient) || !allowedRecipient(recipient)) {
    res.writeHead(403, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "recipient not allowed" }));
    return;
  }
  const scene = u.searchParams.get("scene") || SCENES[Math.floor(Math.random() * SCENES.length)];
  try {
    const out = await sendSelfie(scene, recipient);'''
s = one(s, old, new, "selfie http")
selfie.write_bytes(s.encode("utf-8"))

s = plugin.read_bytes().decode("utf-8")
s = one(s,
        "const wantSelfie = evt.messageType === 'private' && voiceOwner",
        "const wantSelfie = evt.messageType === 'private' && voiceEligible",
        "plugin photo eligibility")
old = """            if (wantSelfie) {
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
            }"""
new = """            if (wantSelfie) {
                // Older image service ignores ?to=; check capability before sending to a friend.
                const ready = voiceOwner ? Promise.resolve(true)
                    : fetch('http://127.0.0.1:9528/health', { signal: AbortSignal.timeout(3000) })
                        .then(async (r) => r.ok && (await r.json()).recipientRouting === true)
                        .catch(() => false);
                ready.then((supported) => {
                    if (!supported) return false;
                    return fetch('http://127.0.0.1:9528/selfie?to=' + encodeURIComponent(String(target)),
                        { signal: AbortSignal.timeout(90000) })
                        .then(async (r) => {
                            const body = await r.json().catch(() => ({}));
                            return r.ok && body.ok === true;
                        });
                })
                    .then((ok) => startTurn(ok))
                    .catch((e) => {
                        console.log('[self] qq photo send failed:', e?.message);
                        startTurn(false);
                    });
            }"""
s = one(s, old, new, "plugin photo call")
plugin.write_bytes(s.encode("utf-8"))
print("photo recipient routing staged")
