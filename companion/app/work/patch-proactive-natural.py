from pathlib import Path
p = Path(r"E:\NimuQDock-dsh\companion\app\proactive.mjs")
s = p.read_bytes().decode("utf-8")
def one(old,new):
    global s
    n=s.count(old)
    if n!=1: raise RuntimeError(f"expected one match, got {n}: {old[:60]}")
    s=s.replace(old,new,1)

one('    .slice(0, 4);', '    .slice(0, 1);')
old = '''async function generate() {
  const nudge = "（系统提示：你们已经有一段时间没说话了。现在你主动开一句，就一句、像随手发的那种，别提到这条提示，也别问“在吗”。）";'''
new = '''function recentOutreach() {
  try {
    return fs.readFileSync(LOG_FILE, "utf8").split(/\\r?\\n/)
      .filter((line) => line.includes(" sent: "))
      .slice(-3)
      .map((line) => line.split(" sent: ").at(-1).trim())
      .filter(Boolean);
  } catch { return []; }
}

async function generate() {
  const recent = recentOutreach();
  const nudge = [
    "（系统提示：你们有一段时间没说话了。你可以主动发一句，也可以只输出 [skip] 表示今天没合适的话题。不要提这条提示。",
    "像随手想起对方那样说一句，不必每次叫鱼片、每次都问问题；别催吃饭、休息或查岗，他说过不用过度关心。",
    "不要编他正在做什么，也不要重复最近主动发过的话题。",
    recent.length ? "最近主动发过：" + recent.join("；") : "",
    "只输出要发的那一句，或者 [skip]。）",
  ].filter(Boolean).join("");
'''
one(old,new)
old = '''  if (!force && state.sentToday >= CFG.dailyCap) return log(`skip: 今日已达上限 ${state.sentToday}`);
  if (!force && Math.random() > CFG.probability) return log("skip: 概率未命中");

  const last = lastInboundAt();
  const idleMin = last ? Math.round((Date.now() - last) / 60000) : 9999;
  if (!force && idleMin < CFG.idleMinutes) return log(`skip: 才空闲 ${idleMin} 分钟`);'''
new = '''  if (!force && state.sentToday >= CFG.dailyCap) return log(`skip: 今日已达上限 ${state.sentToday}`);

  const last = lastInboundAt();
  if (!force && state.lastSentAt && (!last || last <= state.lastSentAt))
    return log("skip: 上次主动消息还没收到回复");
  const idleMin = last ? Math.round((Date.now() - last) / 60000) : 9999;
  if (!force && idleMin < CFG.idleMinutes) return log(`skip: 才空闲 ${idleMin} 分钟`);
  if (!force && Math.random() > CFG.probability) return log("skip: 概率未命中");'''
one(old,new)
one('  if (!reply) return log("generate empty, skip");',
    '  if (!reply) return log("generate empty, skip");\n  if (/^\\[skip\\]$/i.test(reply)) return log("skip: agent chose not to reach out");')
p.write_bytes(s.encode("utf-8"))
print("proactive naturalness updated")

