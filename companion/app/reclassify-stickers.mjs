// 按 manifest 的 tags 重新归类已下载的表情包（不重新下载），并重建 index.json
import fs from "node:fs";
import path from "node:path";

const DIR = "E:\\NimuQDock-dsh\\companion\\stickers";
const BASES = ["https://cdn.jsdelivr.net/gh/EDMOK/blue-fish-archive@main/", "https://raw.githubusercontent.com/EDMOK/blue-fish-archive/main/"];
const CATS = ["开心", "撒娇", "难过", "委屈", "安慰", "鼓励", "无语", "生气", "害羞", "吃瓜", "加油", "晚安", "疑问", "感谢", "通用"];

// 顺序有意义：越靠前优先级越高
const RULES = [
  [/委屈|哭|被欺负|可怜/, "委屈"],
  [/撒娇|亲亲|贴贴|要抱|黏/, "撒娇"],
  [/安慰|抱抱|摸头|拍拍|陪/, "安慰"],
  [/感谢|谢谢/, "感谢"],
  [/鼓励|加油|冲|可以的|支持/, "鼓励"],
  [/难过|伤心|低落|破防/, "难过"],
  [/生气|怒|炸毛|骂/, "生气"],
  [/害羞|脸红|羞/, "害羞"],
  [/吃|饭|饿|外卖|干饭/, "吃瓜"],
  [/睡|困|摸鱼|躺|晚安/, "晚安"],
  [/问|疑惑|啥|为什么|不解/, "疑问"],
  [/无语|沉默|绷|抽象|服了/, "无语"],
  [/笑|开心|乐|哈|喜|好耶/, "开心"],
];

const mapCat = (tags = []) => {
  const s = tags.join(" ");
  for (const [re, cat] of RULES) if (re.test(s)) return cat;
  return "通用";
};

async function getJson(rel) {
  for (const b of BASES) {
    try {
      const r = await fetch(b + rel, { signal: AbortSignal.timeout(60000) });
      if (r.ok) return JSON.parse(await r.text());
    } catch { /* try next */ }
  }
  return null;
}

const manifest = await getJson("stickers/manifest.json");
if (!manifest) { console.error("manifest 拉取失败"); process.exit(1); }
const tagByBase = new Map();
for (const it of manifest) {
  const base = String(it.filename ?? "").replace(/\.[a-z0-9]+$/i, "");
  if (base) tagByBase.set(base, it.tags ?? []);
}
console.log("manifest entries:", tagByBase.size);

for (const c of CATS) fs.mkdirSync(path.join(DIR, c), { recursive: true });

let moved = 0;
const items = [];
for (const c of CATS) {
  const dir = path.join(DIR, c);
  for (const f of fs.readdirSync(dir)) {
    if (!/\.(png|jpg|jpeg|webp|gif)$/i.test(f)) continue;
    const base = f.replace(/\.[a-z0-9]+$/i, "");
    const tags = tagByBase.get(base) ?? [];
    const target = mapCat(tags);
    const src = path.join(dir, f);
    const dst = path.join(DIR, target, f);
    if (target !== c) {
      try { if (fs.existsSync(dst)) fs.unlinkSync(src); else { fs.renameSync(src, dst); moved++; } } catch { /* noop */ }
    }
    items.push({ rel: `${target}/${f}`, cat: target, tags, addedAt: Date.now() });
  }
}
const seen = new Set();
const dedup = items.filter((i) => (seen.has(i.rel) ? false : (seen.add(i.rel), true)));
fs.writeFileSync(path.join(DIR, "index.json"), JSON.stringify({ version: 1, items: dedup }, null, 2), "utf8");
const byCat = {};
for (const it of dedup) byCat[it.cat] = (byCat[it.cat] ?? 0) + 1;
console.log("moved:", moved, "indexed:", dedup.length);
console.log(JSON.stringify(byCat, null, 2));
