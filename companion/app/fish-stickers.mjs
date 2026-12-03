// 从 blue-fish-archive（蓝色大肥鱼档案馆）下载表情包到 E 盘，并生成插件用的 index.json
// 数据来源：https://github.com/EDMOK/blue-fish-archive （CC BY-NC-SA 4.0，非商业，署名：上善无形 / ZipZipPipe / EDMOK）
// 用法：node fish-stickers.mjs [数量，默认 120]
import fs from "node:fs";
import path from "node:path";

const ROOT = "E:\\NimuQDock-dsh\\companion";
const DIR = path.join(ROOT, "stickers");
const BASES = [
  "https://cdn.jsdelivr.net/gh/EDMOK/blue-fish-archive@main/",
  "https://raw.githubusercontent.com/EDMOK/blue-fish-archive/main/",
];
const LIMIT = Number(process.argv[2] ?? 120);

async function getRetry(rel, tries = 3) {
  let last = "";
  for (let i = 0; i < tries; i++) {
    for (const base of BASES) {
      try {
        const r = await fetch(base + rel, { signal: AbortSignal.timeout(45000) });
        if (r.ok) return Buffer.from(await r.arrayBuffer());
        last = `HTTP ${r.status}`;
      } catch (e) { last = e.message; }
    }
    await new Promise((r) => setTimeout(r, 1200 * (i + 1)));
  }
  throw new Error(last);
}

// 插件支持的分类
const CATS = ["开心", "撒娇", "难过", "委屈", "安慰", "鼓励", "无语", "生气", "害羞", "吃瓜", "加油", "晚安", "疑问", "感谢", "通用"];

// 档案馆 tags -> 插件分类（命中不了就进「通用」）
const TAG_MAP = [
  [/吃|饭|饿|外卖/, "吃瓜"],
  [/笑|开心|乐|哈|喜/, "开心"],
  [/撒娇|黏|抱|贴/, "撒娇"],
  [/哭|难过|伤心|委屈/, "难过"],
  [/生气|怒|炸|骂/, "生气"],
  [/无语|沉默|绷|抽象/, "无语"],
  [/睡|困|晚安|摸鱼|躺/, "晚安"],
  [/加油|努力|冲|卷/, "加油"],
  [/害羞|脸红|羞/, "害羞"],
  [/问|疑惑|啥|为什么/, "疑问"],
  [/谢|感谢/, "感谢"],
  [/安慰|抱抱|拍拍/, "安慰"],
  [/鼓励|可以的|支持/, "鼓励"],
];

const mapCat = (tags = []) => {
  const s = tags.join(" ");
  for (const [re, cat] of TAG_MAP) if (re.test(s)) return cat;
  return "通用";
};

async function main() {
  fs.mkdirSync(DIR, { recursive: true });
  for (const c of CATS) fs.mkdirSync(path.join(DIR, c), { recursive: true });

  const manifestBuf = await getRetry("stickers/manifest.json");
  const all = JSON.parse(manifestBuf.toString("utf8"));
  // 优先取有 tags 的、尺寸适中的
  const pool = all.filter((x) => x.large && x.filename);
  const picked = pool.slice(0, LIMIT);
  console.log(`manifest ${all.length} 条，本次下载 ${picked.length} 张`);

  const items = [];
  let ok = 0, fail = 0;
  for (const it of picked) {
    const cat = mapCat(it.tags);
    const ext = ".webp";
    const name = it.filename.replace(/\.[a-z0-9]+$/i, "") + ext;
    const dest = path.join(DIR, cat, name);
    try {
      if (!fs.existsSync(dest)) {
        const buf = await getRetry(it.large);
        if (buf.length < 1000) throw new Error("too small");
        fs.writeFileSync(dest, buf);
        await new Promise((r) => setTimeout(r, 120));
      }
      items.push({ rel: `${cat}/${name}`, cat, tags: it.tags ?? [], addedAt: Date.now() });
      ok++;
      if (ok % 20 === 0) console.log(`  ...${ok}`);
    } catch (e) {
      fail++;
    }
  }
  fs.writeFileSync(path.join(DIR, "index.json"), JSON.stringify({ version: 1, items }, null, 2), "utf8");
  const byCat = {};
  for (const it of items) byCat[it.cat] = (byCat[it.cat] ?? 0) + 1;
  console.log(`完成: 成功 ${ok} 张，失败 ${fail} 张`);
  console.log(JSON.stringify(byCat, null, 2));
  console.log("图库:", DIR);
}

await main();
