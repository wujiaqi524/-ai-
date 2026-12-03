// 重置大肥鱼的记忆/对话，分 4 档。默认只预览，加 --yes 才真改。
//   node reset-companion.mjs A           只看会改什么
//   node reset-companion.mjs A --yes     真改
// A 只清跟鱼片的聊天记录（保留她记住的事实）
// B = A + 情绪归零
// C = B + 清掉【关于鱼片】的事实记忆（她重新认识你，人设不变）
// D = C + 清掉所有好友的 agent 与聊天记录（彻底重来）
import fs from "node:fs";
import { userRegistry } from './user-registry.mjs';

const APP = "E:\\NimuQDock-dsh\\companion\\app";
const SELF = "E:\\NimuQDock-dsh\\companion\\dsh-home\\storages\\self.json";
const USERS = APP + "\\users.json";
const PERSONA = APP + "\\persona-xiaojingyu.txt";
const BASE = APP + "\\persona-base.txt";
const MEMSTATE = APP + "\\memory-state.json";

const level = String(process.argv[2] ?? "").toUpperCase();
const apply = process.argv.includes("--yes");
if (!["A", "B", "C", "D"].includes(level)) {
  console.log("用法: node reset-companion.mjs A|B|C|D [--yes]");
  process.exit(1);
}

const users = JSON.parse(fs.readFileSync(USERS, "utf8"));
const owner = String(users.owner ?? "");
const ownerAgent = String(users.agents?.[owner] ?? "");
const self = JSON.parse(fs.readFileSync(SELF, "utf8"));
const t = self.tables;
const hist = t.chat_hist?.all ?? {};
const affect = t.affect ?? {};
const mood = t.mood ?? {};

const changes = [];
const add = (s) => { changes.push(s); console.log("  · " + s); };

console.log(`级别 ${level}${apply ? "（执行）" : "（预览，不修改）"}  owner=${owner} agent=${ownerAgent}`);

// A: 清对话
if (hist["qq:" + owner]) add(`清空 qq:${owner} 的聊天记录（${hist["qq:" + owner].length} 条）`);
if (hist[ownerAgent]) add(`清空 agent ${ownerAgent} 的上下文记录（${hist[ownerAgent].length} 条）`);

// B: 清情绪
const ak = "a:" + ownerAgent;
if (level >= "B") {
  if (affect[ak]) add(`清空情绪 affect（${JSON.stringify(affect[ak].labels ?? [])}）`);
  if (mood[ak]) add(`清空 mood（dayKey=${mood[ak].dayKey ?? ""}）`);
}

// C: 清【关于鱼片】事实
let personaText = "";
if (level >= "C") {
  const full = fs.readFileSync(PERSONA, "utf8");
  const base = fs.readFileSync(BASE, "utf8").trimEnd();
  const idx = full.indexOf("【关于鱼片】");
  personaText = idx > 0 ? full.slice(0, idx).trimEnd() : base;
  const removed = idx > 0 ? full.length - personaText.length : 0;
  add(`人设文件去掉【关于鱼片】等记忆段落（约 ${removed} 字），保留性格/说话方式/外观`);
  if (fs.existsSync(MEMSTATE)) {
    const st = JSON.parse(fs.readFileSync(MEMSTATE, "utf8"));
    add(`memory-state 清空 facts（当前 ${(st.facts ?? []).length} 条）`);
  }
}

// D: 清好友
if (level === "D") {
  const friendHist = Object.keys(hist).filter((k) => k !== "qq:" + owner && k !== ownerAgent);
  if (friendHist.length) add(`删除 ${friendHist.length} 个好友/测试号的历史：${friendHist.join(", ")}`);
  const friendAgents = (t.chat_agents?.all ?? []).filter((a) => String(a.id).startsWith("ag-qq-"));
  if (friendAgents.length) add(`删除 ${friendAgents.length} 个好友 agent：${friendAgents.map((a) => a.id).join(", ")}`);
  const otherAffect = Object.keys(affect).filter((k) => k.startsWith("a:ag-qq-"));
  if (otherAffect.length) add(`删除 ${otherAffect.length} 条好友情绪记录`);
}

if (!apply) {
  console.log("\n预览结束。确认无误后加 --yes 执行。");
  process.exit(0);
}

// ---- 备份 ----
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const bak = `E:\\NimuQDock-dsh\\companion\\app\\backup\\reset-${stamp}`;
fs.mkdirSync(bak, { recursive: true });
fs.copyFileSync(SELF, bak + "\\self.json");
fs.copyFileSync(USERS, bak + "\\users.json");
fs.copyFileSync(PERSONA, bak + "\\persona-xiaojingyu.txt");
if (fs.existsSync(MEMSTATE)) fs.copyFileSync(MEMSTATE, bak + "\\memory-state.json");
console.log(`\n备份到 ${bak}`);

// ---- A ----
delete hist["qq:" + owner];
delete hist[ownerAgent];

// ---- B ----
if (level >= "B") {
  delete affect[ak];
  delete mood[ak];
}

// ---- C ----
if (level >= "C") {
  fs.writeFileSync(PERSONA, personaText + "\n", "utf8");
  if (fs.existsSync(MEMSTATE)) {
    const st = JSON.parse(fs.readFileSync(MEMSTATE, "utf8"));
    st.facts = [];
    fs.writeFileSync(MEMSTATE, JSON.stringify(st, null, 2), "utf8");
  }
}

// ---- D ----
if (level === "D") {
  for (const k of Object.keys(hist)) {
    if (k !== "qq:" + owner && k !== ownerAgent) delete hist[k];
  }
  if (t.chat_agents?.all) {
    t.chat_agents.all = t.chat_agents.all.filter((a) => !String(a.id).startsWith("ag-qq-"));
  }
  for (const k of Object.keys(affect)) if (k.startsWith("a:ag-qq-")) delete affect[k];
  for (const k of Object.keys(mood)) if (k.startsWith("a:ag-qq-")) delete mood[k];
  const agents = {};
  if (ownerAgent) agents[owner] = ownerAgent;
  userRegistry.transact(current => { current.agents = agents; });
}

fs.writeFileSync(SELF, JSON.stringify(self, null, 2), "utf8");
console.log(`完成：${changes.length} 项修改已写入。`);
if (level >= "C") console.log("下一步需要重启 DSH，让新的人设生效（我会帮你做）。");
