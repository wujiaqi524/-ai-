// 一天效果汇报：统计最近 24h 的说说 / 主动找人 / 记忆 / 自拍，并检查服务状态。
// 用法：node daily-report.mjs
import fs from "node:fs";
import path from "node:path";

const LOG = "E:\\NimuQDock-dsh\\companion\\app\\logs";
const OUT = path.join(LOG, "daily-report.txt");
const WINDOW_H = 24;

function readLines(name) {
  const p = path.join(LOG, name);
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean);
}

function ts(line) {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z)/.exec(line);
  return m ? Date.parse(m[1]) : null;
}

function body(line) {
  const m = /^\S+Z\s?(.*)$/s.exec(line);
  return m ? m[1] : line;
}

const since = Date.now() - WINDOW_H * 3600 * 1000;
function recent(name) {
  return readLines(name).filter((l) => {
    const t = ts(l);
    return t !== null && t >= since;
  });
}

const fmt = (t) => new Date(t).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
const out = [];
const say = (s = "") => { out.push(s); console.log(s); };

say("===== 大肥鱼 24 小时效果汇报 =====");
say(`统计区间：最近 ${WINDOW_H} 小时（截至 ${fmt(Date.now())}）`);
say();

// ---- 说说 ----
const qz = recent("qzone.log");
const posted = qz.filter((l) => body(l).startsWith("已发布"));
const qzSkip = qz.filter((l) => body(l).startsWith("skip:"));
const qzSkipReasons = {};
for (const l of qzSkip) {
  const r = body(l).replace(/^skip:\s*/, "").replace(/\s*[\d.]+\s*$/, "");
  qzSkipReasons[r] = (qzSkipReasons[r] || 0) + 1;
}
say("【说说】");
say(`  成功发布：${posted.length} 条`);
if (posted.length) {
  const times = posted.map((l) => fmt(ts(l)));
  say(`  发布时间：${times.join("  |  ")}`);
  const texts = qz.filter((l) => body(l).startsWith("内容:")).map((l) => {
    const b = body(l).replace(/^内容:\s*/, "").split(" | 配图prompt:")[0];
    return b;
  });
  if (texts.length) {
    say("  最近几条内容：");
    for (const t of texts.slice(-3)) say(`    · ${t}`);
  }
  const real = qz.filter((l) => body(l).startsWith("配图用真图")).length;
  say(`  真图配图：${real} 次`);
} else {
  say("  最近 24 小时没有发说说（也可能是她不想发 / 不在时段 / 概率没中）");
}
if (Object.keys(qzSkipReasons).length) {
  say("  跳过原因：" + Object.entries(qzSkipReasons).map(([k, v]) => `${k}×${v}`).join("，"));
}
const qzErr = qz.filter((l) => /失败|error/i.test(body(l)));
if (qzErr.length) say(`  ⚠ 报错 ${qzErr.length} 条，最后一条：${body(qzErr[qzErr.length - 1]).slice(0, 80)}`);
say();

// ---- 主动找人 ----
const pr = recent("proactive.log");
const sent = pr.filter((l) => body(l).startsWith("sent:"));
const triggers = pr.filter((l) => body(l).startsWith("trigger:"));
const prSkipReasons = {};
for (const l of pr.filter((x) => body(x).startsWith("skip:"))) {
  const r = body(l).replace(/^skip:\s*/, "").replace(/\s*[\d.]+\s*$/, "").replace(/\s*\d+\s*分钟$/, "");
  prSkipReasons[r] = (prSkipReasons[r] || 0) + 1;
}
say("【主动找人】");
say(`  实际发出：${sent.length} 条（判定触发 ${triggers.length} 次）`);
for (const l of sent.slice(-3)) say(`    · ${body(l).replace(/^sent:\s*/, "").slice(0, 60)}`);
if (Object.keys(prSkipReasons).length) {
  say("  未发原因：" + Object.entries(prSkipReasons).map(([k, v]) => `${k}×${v}`).join("，"));
}
const prErr = pr.filter((l) => /failed|error/i.test(body(l)));
if (prErr.length) say(`  ⚠ 报错 ${prErr.length} 条，最后：${body(prErr[prErr.length - 1]).slice(0, 80)}`);
say();

// ---- 记忆 ----
const mem = recent("memory.log");
const memUpd = mem.filter((l) => body(l).startsWith("记忆更新"));
say("【记忆 / 人设】");
if (memUpd.length) {
  for (const l of memUpd.slice(-3)) say(`    · ${fmt(ts(l))}  ${body(l)}`);
} else {
  say("  最近 24h 没有新的记忆更新（凌晨 3~6 点才跑，或聊天太少 < 8 条）");
}
const memSkip = mem.filter((l) => body(l).startsWith("skip:"));
if (memSkip.length) say(`  跳过：${memSkip.length} 次（最后：${body(memSkip[memSkip.length - 1])}）`);
say();

// ---- 自拍 ----
const sf = recent("selfie.log");
const sfSent = sf.filter((l) => body(l).startsWith("sent scene="));
say("【照片】");
say(`  发出图片：${sfSent.length} 张`);
for (const l of sfSent.slice(-3)) {
  const b = body(l);
  const m = /->\s*(.+)$/.exec(b);
  say(`    · ${m ? path.basename(m[1]).slice(0, 40) : b.slice(0, 40)}`);
}
say();

// ---- 服务状态 ----
async function post(url, payload) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload ?? {}),
    signal: AbortSignal.timeout(8000),
  });
  return r.json();
}
say("【服务状态】");
try {
  const q = await post("http://127.0.0.1:3081/self/api/qq-get");
  const acc = q?.value?.accounts?.[0];
  say(`  QQ：${acc ? `${acc.name} / ${acc.state?.phase}` : "无账号"}`);
} catch (e) {
  say(`  QQ：查询失败（${e.message.slice(0, 40)}）`);
}
try {
  const s = await post("http://127.0.0.1:3081/self/api/state");
  const v = s?.value ?? {};
  say(`  情绪：${v.mood ?? "n/a"}  |  主动：${v.proactive?.enabled ? "开" : "关"}  今天已发 ${v.proactive?.deliveredToday ?? 0}/${v.proactive?.dailyCap ?? "?"}  静默 ${v.proactive?.quietHours ?? "?"}`);
} catch (e) {
  say(`  情绪：查询失败（${e.message.slice(0, 40)}）`);
}

// ---- 资源 ----
const portDir = "E:\\NimuQDock-dsh\\companion\\portrait";
const stickerDir = "E:\\NimuQDock-dsh\\companion\\stickers";
const count = (dir, exts) => {
  let n = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (exts.some((x) => e.name.toLowerCase().endsWith(x))) n++;
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return n;
};
say("【图池】");
say(`  portrait：${count(portDir, [".png", ".jpg", ".jpeg", ".webp"])} 张   |   stickers：${count(stickerDir, [".png", ".jpg", ".webp"])} 张`);
say();

fs.writeFileSync(OUT, out.join("\r\n"), "utf8");
console.log(`(已保存到 ${OUT})`);
