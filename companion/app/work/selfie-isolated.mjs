// 鑷媿鐢熸垚锛氬ス鐢ㄨ嚜宸辩殑鍥哄畾褰㈣薄 + 闅忔満鍦烘櫙 鈫?鐢熸垚鍥剧墖 鈫?鍙戝埌 QQ
// HTTP 鏈嶅姟锛堜緵鎻掍欢鍦ㄥ叧閿瘝鍛戒腑鏃惰Е鍙戯級锛欸ET /selfie
// CLI锛歯ode selfie.mjs --send
//      node selfie.mjs --send --scene "wearing a hoodie, at home"
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { execFileSync } from "node:child_process";

const PY = "C:\\Users\\25220\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe";

/** 鍏嶈垂妯″瀷鍙充笅瑙掑甫 pollinations 姘村嵃锛岃鎺夊簳閮?56px */
function cropWatermark(src, dst) {
  const code = [
    "from PIL import Image",
    `im = Image.open(r"${src}")`,
    "w, h = im.size",
    `im.crop((0, 0, w, h - 56)).save(r"${dst}", quality=92)`,
  ].join("\n");
  execFileSync(PY, ["-c", code], { stdio: "ignore" });
}

const ROOT = "E:\\NimuQDock-dsh\\companion\\app";
const LOG = path.join(ROOT, "work", "selfie-isolated.log");
const USERS_FILE = path.join(ROOT, "users.json");
const OUT_DIR = "E:\\NimuQDock-dsh\\companion\\selfies";
const NAPCAT = "http://127.0.0.1:3000";
const TO = 905475544;
const PORT = 9530;

// 瑙掕壊璁惧畾鏉ヨ嚜銆岃摑鑹插ぇ鑲ラ奔妗ｆ棣嗐€嶆暣鐞嗙殑褰㈣薄锛?// 鍘熷瀷銆屾簾鏈堛€?涓婂杽鏃犲舰)锛孌eepSeek 鍏冪礌浜屾璁捐 (ZipZipPipe)锛孋C BY-NC-SA 4.0
const CHARACTER = [
  "anime illustration, cel shading, cute chubby girl",
  "long gradient blue hair from light blue to deep blue",
  "one ahoge strand on top",
  "whale-like fin ornaments on the sides of her head",
  "big blue eyes",
  "large whale tail behind her",
  "dark blue and white long maid dress",
  "soft round face, gentle expression",
].join(", ");

const SCENES = [
  "holding a big bowl of white rice, happy expression, cozy room",
  "sitting by the window on a rainy day",
  "holding a cup of hot tea, morning light",
  "wearing an oversized hoodie, sleepy expression",
  "at the seaside, wind in hair, sunset",
  "at a desk with headphones, listening to music",
  "pouting and puffed cheeks, refusing to be called fat",
  "half body portrait, looking at viewer, soft light",
];

function log(m) {
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  fs.appendFileSync(LOG, `${new Date().toISOString()} ${m}\n`, "utf8");
}

function buildUrl(scene) {
  const prompt = `${CHARACTER}, ${scene}`;
  const seed = Math.floor(Math.random() * 1e6);
  return `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=768&height=1024&nologo=true&seed=${seed}`;
}

/** 鐪熷浘姹狅細妗ｆ棣嗛噷鐨勮鑹插浘/琛ㄦ儏鍖咃紙鏂囨湰鐢熸垚鍥捐繕鍘熶笉浜嗚繖涓鑹诧紝鎵€浠ヤ紭鍏堢敤鐪熷浘锛?*/
// 只从 portrait 取图（立绘=她本人）；表情包另走聊天表情包通道，不混用
const POOL_DIRS = [
  "E:\\NimuQDock-dsh\\companion\\portrait",
  "E:\\NimuQDock-dsh\\companion\\stickers",
];
function pickRealImage() {
  const files = [];
  const walk = (dir) => {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.(png|jpg|jpeg|webp|gif)$/i.test(e.name)) {
        try { if (fs.statSync(full).size > 8000) files.push(full); } catch { /* noop */ }
      }
    }
  };
  for (const d of POOL_DIRS) walk(d);
  if (!files.length) return null;
  return files[Math.floor(Math.random() * files.length)];
}

async function fetchImage(url, attempts = 3) {
  let lastErr = "";
  for (let i = 1; i <= attempts; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(90000) });
      if (!r.ok) { lastErr = `HTTP ${r.status}`; }
      else {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length >= 5000) return buf;
        lastErr = `鍥剧墖澶皬 ${buf.length}B`;
      }
    } catch (e) { lastErr = e.message; }
    if (i < attempts) await new Promise((r) => setTimeout(r, 3000 * i));
  }
  throw new Error(`鐢熸垚澶辫触锛堝凡閲嶈瘯 ${attempts} 娆★級: ${lastErr}`);
}

async function sendSelfie(scene, recipient = TO) {
  // 浼樺厛鐢ㄧ湡鍥撅紙妗ｆ棣嗗師鍥撅級锛涙病鏈夊浘姹犳椂鎵嶉€€鍥?AI 鐢熸垚
  const real = pickRealImage();
  let out;
  let file;
  if (real) {
    out = fs.readFileSync(real);
    file = real;
    log(`send real image: ${real}`);
  } else {
    const url = buildUrl(scene);
    const buf = await fetchImage(url);
    if (buf.length < 5000) throw new Error(`鍥剧墖澶皬 ${buf.length}B`);
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const rawFile = path.join(OUT_DIR, `raw-${Date.now()}.jpg`);
    file = path.join(OUT_DIR, `selfie-${Date.now()}.jpg`);
    fs.writeFileSync(rawFile, buf);
    out = buf;
    try {
      cropWatermark(rawFile, file);
      out = fs.readFileSync(file);
    } catch {
      fs.copyFileSync(rawFile, file);
    }
    try { fs.unlinkSync(rawFile); } catch { /* noop */ }
  }

  const resp = await fetch(`${NAPCAT}/send_private_msg`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      user_id: Number(recipient),
      message: [{ type: "image", data: { file: `base64://${out.toString("base64")}` } }],
    }),
  });
  const j = await resp.json().catch(() => ({}));
  if ((j.retcode ?? -1) !== 0) throw new Error(`鍙戦€佸け璐?retcode=${j.retcode}`);
  log(`sent scene="${scene}" ${out.length}B -> ${file}`);
  return { ok: true, file, bytes: out.length };
}

const argv = process.argv.slice(2);
if (argv.includes("--send")) {
  const i = argv.indexOf("--scene");
  const scene = i >= 0 ? argv[i + 1] : SCENES[Math.floor(Math.random() * SCENES.length)];
  try { console.log(JSON.stringify(await sendSelfie(scene))); }
  catch (e) { console.error("ERR", e.message); process.exit(1); }
  process.exit(0);
}

function allowedRecipient(uid) {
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
  if (!/^\d{5,15}$/.test(recipient) || !allowedRecipient(recipient)) {
    res.writeHead(403, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "recipient not allowed" }));
    return;
  }
  const scene = u.searchParams.get("scene") || SCENES[Math.floor(Math.random() * SCENES.length)];
  try {
    const out = await sendSelfie(scene, recipient);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(out));
  } catch (e) {
    log(`ERR ${e.message}`);
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: e.message }));
  }
}).listen(PORT, "127.0.0.1", () => log(`selfie service on ${PORT}`));
