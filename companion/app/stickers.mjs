// 表情包图库：建目录 + 重建 index.json
// 用法：node stickers.mjs           只重建索引
//       node stickers.mjs --dirs    只建目录（首次给用户放图用）
// 图库位置：C:\Users\25220\.dsh\stickers\<分类>\图片
// 分类固定为插件识别的那 14 个 + 通用
import fs from "node:fs";
import path from "node:path";

const DIR = "C:\\Users\\25220\\.dsh\\stickers";
const CATS = ["开心", "撒娇", "难过", "委屈", "安慰", "鼓励", "无语", "生气", "害羞", "吃瓜", "加油", "晚安", "疑问", "感谢", "通用"];
const IMG = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);

fs.mkdirSync(DIR, { recursive: true });
for (const c of CATS) fs.mkdirSync(path.join(DIR, c), { recursive: true });

if (!process.argv.includes("--dirs")) {
  const items = [];
  for (const c of CATS) {
    const full = path.join(DIR, c);
    for (const f of fs.readdirSync(full)) {
      if (!IMG.has(path.extname(f).toLowerCase())) continue;
      items.push({ rel: `${c}/${f}`, cat: c, tags: [], addedAt: Date.now() });
    }
  }
  fs.writeFileSync(path.join(DIR, "index.json"), JSON.stringify({ version: 1, items }, null, 2), "utf8");
  console.log(`index rebuilt: ${items.length} 张`);
  const byCat = {};
  for (const it of items) byCat[it.cat] = (byCat[it.cat] ?? 0) + 1;
  console.log(JSON.stringify(byCat, null, 2));
} else {
  console.log("dirs ready:", DIR);
}
