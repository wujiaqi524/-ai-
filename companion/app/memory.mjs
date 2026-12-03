// 记忆摘要：把聊天压缩成少量长期事实，追加到人设尾部（每轮只多几百 token，不拖全量历史）
// 用法：node memory.mjs          每天凌晨 3 点后跑一次（长驻）
//       node memory.mjs --force  立刻跑一次
//       node memory.mjs --show   只看当前人设尾部
import fs from "node:fs";
import path from "node:path";
import { mergeOwnerDialogue } from './memory-dialogue.mjs';

const ROOT = "E:\\NimuQDock-dsh\\companion\\app";
const BASE_FILE = path.join(ROOT, "persona-base.txt");
const PERSONA_FILE = path.join(ROOT, "persona-xiaojingyu.txt");
const USERS_FILE = path.join(ROOT, "users.json");
const STATE_FILE = path.join(ROOT, "memory-state.json");
const LOG = path.join(ROOT, "logs", "memory.log");
const DSH = "http://127.0.0.1:3081";
const AGENT = "ag-s_mvnr94xy_7egx3y";
const MAX_FACTS = 8;
const MAX_BLOCK_CHARS = 700;

const log = (m) => {
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  fs.appendFileSync(LOG, `${new Date().toISOString()} ${m}\n`, "utf8");
};
const state = () => { try { return JSON.parse(fs.readFileSync(STATE_FILE, "utf8")); } catch { return {}; } };
const saveState = (s) => fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2), "utf8");

/** 首次运行时把人设正文存成 base（去掉旧的记忆块） */
function ensureBase() {
  if (fs.existsSync(BASE_FILE)) return;
  const cur = fs.existsSync(PERSONA_FILE) ? fs.readFileSync(PERSONA_FILE, "utf8") : "";
  const cut = cur.indexOf("【关于鱼片】");
  fs.writeFileSync(BASE_FILE, (cut >= 0 ? cur.slice(0, cut) : cur).trimEnd(), "utf8");
  log("base persona saved");
}

async function history(limit = 120) {
  const users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
  if (!/^\d{5,15}$/.test(String(users.owner))) throw new Error('Owner identity unavailable');
  const histories = await Promise.all([AGENT, `qq:${users.owner}`].map(async (agentId) => {
    const r = await fetch(`${DSH}/self/api/chat-history`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ agentId }), signal: AbortSignal.timeout(15000),
    });
    const j = await r.json();
    if (!r.ok || !j.ok) throw new Error('Owner history unavailable');
    return j.value?.messages ?? [];
  }));
  return mergeOwnerDialogue(histories, limit);
}

async function summarize(msgs) {
  const dialog = msgs.map((m) => `${m.role === 'user' ? '用户亲口说' : '助手回复（非用户事实）'}：${String(m.content).replace(/\n+/g, ' ').slice(0, 160)}`).join('\n');
  const r = await fetch(`${DSH}/self/api/memory-draft`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ dialog, previous: state().facts ?? [] }), signal: AbortSignal.timeout(90000),
  });
  const result = await r.json();
  if (!r.ok || result.ok !== true) throw new Error('Memory draft unavailable');
  return String(result.value?.reply ?? '').trim();
}

function cleanFacts(reply) {
  return reply
    .split(/\n+/)
    .map((s) => s.replace(/^[-*·\d.、\s]+/, "").trim())
    .filter((s) => s.length > 1 && s.length <= 60)
    .slice(0, MAX_FACTS);
}

/** 按 [鱼片] / [相处] 两块切分，缺一块就为空 */
function splitSections(reply) {
  const lines = reply.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  const out = { facts: [], style: [] };
  let cur = null;
  for (const l of lines) {
    if (/^\[?鱼片\]?[:：]?$/.test(l) || /^\[鱼片\]/.test(l)) { cur = "facts"; continue; }
    if (/^\[?相处\]?[:：]?$/.test(l) || /^\[相处\]/.test(l)) { cur = "style"; continue; }
    if (!cur) continue;
    const t = l.replace(/^[-*·\d.、\s]+/, "").trim();
    if (t.length > 1 && t.length <= 60) out[cur].push(t);
  }
  return { facts: out.facts.slice(0, MAX_FACTS), style: out.style.slice(0, 5) };
}

async function run(force = false) {
  ensureBase();
  const st = state();
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', hour12: false }).format(new Date()));
  if (!force) {
    if (h < 3 || h > 6) return log("skip: 不在凌晨窗口");
    // AgentSoul is maintained only by this normal nightly scheduler, never a forced test.
    try {
      const r = await fetch(`${DSH}/self/api/agentsoul-nightly`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(240000),
      });
      const result = await r.json();
      log(`agentsoul nightly ${r.ok && result.ok ? 'ok' : 'unavailable'} ${JSON.stringify(result.value ?? {})}`);
    } catch (error) { log(`agentsoul nightly unavailable: ${error.message}`); }
    if (st.lastRunDay === today) return log("skip: 今天已总结");
  }
  const msgs = await history();
  if (msgs.length < 8) return log(`skip: 消息太少 (${msgs.length})`);

  let reply;
  try { reply = await summarize(msgs); } catch (e) { return log(`总结失败: ${e.message}`); }
  const { facts, style } = splitSections(reply);
  if (!facts.length && !style.length) return log("总结为空，保留旧记忆");

  const parts = [];
  if (facts.length) parts.push("【关于鱼片】\n" + facts.map((f) => `- ${f}`).join("\n"));
  if (style.length) parts.push("【相处方式】\n" + style.map((f) => `- ${f}`).join("\n"));
  let block = parts.join("\n\n");
  if (block.length > MAX_BLOCK_CHARS) block = block.slice(0, MAX_BLOCK_CHARS);

  const base = fs.readFileSync(BASE_FILE, "utf8").trimEnd();
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(USERS_FILE, "utf8")); } catch { }
  const ownerId = String(cfg.owner ?? "");
  const ownerNick = cfg.nicks?.[ownerId] || "鱼片";
  const ownerPersona = `${whoHeader(ownerId, ownerNick, true)}\n\n${base}\n\n${block}`;
  fs.writeFileSync(PERSONA_FILE, `${base}\n\n${block}`, "utf8"); // 文件只存 base+记忆，头部运行时拼

  const up = await fetch(`${DSH}/self/api/agents-update`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: AGENT, name: "小鲸鱼", persona: ownerPersona.slice(0, 3000) }),
  });
  const ok = up.status === 200;
  log(`记忆更新 ${ok ? "ok" : "fail"} facts=${facts.length} style=${style.length} chars=${ownerPersona.length}`);
  if (ok) saveState({ ...st, lastRunDay: today, lastRunAt: Date.now(), facts });
  // 人设只由「管理员对话」塑造；好友只同步基础人设，不含鱼片的私人记忆
  if (ok) await syncPersonaToFriends(base);
}

/** "你现在在跟谁聊天"的开头（与插件里的 whoHeader 保持一致） */
function whoHeader(uid, nick, isOwner) {
  const name = String(nick || "").trim() || `QQ${uid}`;
  const lines = ["【你现在在跟谁聊天】", `- 对方：${name}（QQ ${uid}）`, `- 关系：${isOwner ? "主人「鱼片」" : "朋友（不是鱼片）"}`];
  if (isOwner) lines.push("- 这就是鱼片本人，你的主人。你们之间可以随便、可以撒娇、可以提以前的事。");
  else {
    lines.push("- 对方是朋友，不是鱼片。按对方自述的称呼和性别说话；不知道就用“你”，别猜。");
    lines.push("- 像朋友闲聊。对方只给短答时，不连续盘问身份、关系或从哪里加来的。");
    lines.push("- 可以偶尔提鱼片，只说已知的表面事；不知道他最近忙什么就说不知道，别编近况，也别向朋友打听。");
    lines.push("- 不透露鱼片的私事、情绪、约定、住址工作；被追问就说“那是他的事，我不方便讲”。");
  }
  return lines.join("\n");
}

/** 把基础人设（不含鱼片私人记忆）同步到所有好友 agent，各自带自己的"在跟谁聊"开头 */
async function syncPersonaToFriends(base) {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(USERS_FILE, "utf8")); } catch { return log("sync: users.json 读取失败"); }
  const ownerId = String(cfg.owner ?? "");
  const entries = Object.entries(cfg.agents ?? {}).filter(([uid]) => uid !== ownerId);
  if (!entries.length) return log("sync: 没有好友 agent");
  let done = 0;
  for (const [uid, agentId] of entries) {
    const nick = cfg.nicks?.[uid] ?? "";
    const persona = `${whoHeader(uid, nick, false)}\n\n${base}`.slice(0, 3000);
    try {
      const r = await fetch(`${DSH}/self/api/agents-update`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: agentId, name: "小鲸鱼", persona }),
      });
      if (r.status === 200) done++;
    } catch { /* 单个失败不影响其他 */ }
  }
  log(`sync: 人设已同步到 ${done}/${entries.length} 个好友 agent`);
}

const argv = process.argv.slice(2);
if (argv.includes("--show")) {
  console.log(fs.existsSync(PERSONA_FILE) ? fs.readFileSync(PERSONA_FILE, "utf8") : "(无)");
  process.exit(0);
}
if (argv.includes("--force")) {
  await run(true);
  process.exit(0);
}
log("memory daemon started");
setInterval(() => { run(false).catch((e) => log(`tick error: ${e.message}`)); }, 30 * 60 * 1000);
