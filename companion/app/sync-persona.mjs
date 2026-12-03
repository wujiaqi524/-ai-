// 手动同步人设：
//  - 管理员 agent：头部"你在跟鱼片聊" + 基础人设 + 私人记忆
//  - 好友 agent ：头部"你在跟某某聊（不是鱼片）" + 基础人设（不含鱼片私人记忆）
// 用法：node sync-persona.mjs
import fs from "node:fs";
import path from "node:path";

const ROOT = "E:\\NimuQDock-dsh\\companion\\app";
const PERSONA_FILE = path.join(ROOT, "persona-xiaojingyu.txt");
const BASE_FILE = path.join(ROOT, "persona-base.txt");
const USERS_FILE = path.join(ROOT, "users.json");
const DSH = "http://127.0.0.1:3081";
const OWNER_AGENT = "ag-s_mvnr94xy_7egx3y";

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

const cfg = JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
const base = fs.readFileSync(BASE_FILE, "utf8").trimEnd();
const fullFile = fs.readFileSync(PERSONA_FILE, "utf8").trim();

const ownerId = String(cfg.owner ?? "");
const ownerNick = cfg.nicks?.[ownerId] || "鱼片";
const ownerPersona = `${whoHeader(ownerId, ownerNick, true)}\n\n${fullFile}`.slice(0, 3000);

let r = await fetch(`${DSH}/self/api/agents-update`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ id: OWNER_AGENT, name: "小鲸鱼", persona: ownerPersona }),
});
console.log(`owner ${ownerId} -> ${r.status}`);

for (const [uid, agentId] of Object.entries(cfg.agents ?? {})) {
  if (uid === ownerId) continue;
  const nick = cfg.nicks?.[uid] ?? "";
  const persona = `${whoHeader(uid, nick, false)}\n\n${base}`.slice(0, 3000);
  r = await fetch(`${DSH}/self/api/agents-update`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: agentId, name: "小鲸鱼", persona }),
  });
  console.log(`friend ${uid} (${agentId}) -> ${r.status}`);
}
