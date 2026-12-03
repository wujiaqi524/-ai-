// Natural opportunities only, with quiet spacing and a pending-reply guard.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { qqReplyBubbles, bubblePause } from './reply-bubbles.mjs';
const ROOT = 'E:/NimuQDock-dsh/companion/app';
const STATE = path.join(ROOT, 'state.json');
const LOG = path.join(ROOT, 'logs/proactive.log');
const OWNER = '905475544';
const MIN_IDLE_MS = 4 * 60 * 60_000;
const OUTREACH_COOLDOWN_MS = 12 * 60 * 60_000;
const DAILY_CAP = 2;
function log(s) { fs.appendFileSync(LOG, `${new Date().toISOString()} ${s}\n`); }
function readState() { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } }
export function createProactiveTick(overrides = {}) {
  const deps = { fetch: globalThis.fetch, now: Date.now, log, readState,
    pause: ms => new Promise(resolve => setTimeout(resolve, ms)),
    saveState: s => fs.writeFileSync(STATE, JSON.stringify(s, null, 2)), ...overrides };
  let busy = false;
  async function api(route, body, timeout = 8000) {
    const r = await deps.fetch('http://127.0.0.1:3081/self/api/' + route, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout),
    });
    const data = await r.json();
    if (!r.ok || data.ok === false) throw Error(route + ' unavailable');
    return data.value;
  }
  async function snapshot() {
    const result = await api('chat-history', { agentId: 'qq:' + OWNER });
    const history = Array.isArray(result) ? result : result?.history ?? result?.messages ?? [];
    return { userAt: Math.max(0, ...history.filter(m => m.role === 'user').map(m => Number(m.ts) || 0)), lastAt: Number(history.at(-1)?.ts) || 0, lastRole: history.at(-1)?.role ?? '' };
  }
  async function inbound() { return (await snapshot()).userAt; }
  return async function tick() {
    if (busy) return deps.log('skip: previous decision still running');
    busy = true;
    try {
      const state = deps.readState();
      const initial = await snapshot();
      if (initial.lastRole === 'user') return deps.log('skip: normal chat reply is still pending');
      const before = initial.userAt;
      const now = deps.now();
      if (!before) return deps.log('skip: no conversation history yet');
      if (now - before < MIN_IDLE_MS) return deps.log('skip: last user message is too recent');
      const lastSentAt = Number(state.lastSentAt) || 0;
      if (lastSentAt > before) return deps.log('skip: waiting for a reply to the previous outreach');
      if (lastSentAt && now - lastSentAt < OUTREACH_COOLDOWN_MS) return deps.log('skip: outreach cooldown');
      const today = new Date(now).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
      const sentToday = state.day === today ? Number(state.sentToday) || 0 : 0;
      if (sentToday >= DAILY_CAP) return deps.log('skip: daily outreach cap reached');
      const generated = await api('companion-draft', { lastSentAt: state.lastSentAt || 0, recent: state.recent ?? [] }, 70000);
      const reply = String(generated?.reply ?? '').trim();
      if ((!reply && !generated?.media) || /^\[skip\]$/iu.test(reply)) return deps.log('skip: 她这次选择不开口');
      if (reply === state.recent?.at(-1)?.text) return deps.log('skip: identical draft');
      const current = await snapshot();
      if (current.userAt !== before || current.lastAt !== initial.lastAt) return deps.log('skip: conversation changed; discard stale outreach');
      const pieces = qqReplyBubbles(reply);
      let sent = 0;
      for (const piece of pieces) {
        if (sent) {
          await deps.pause(bubblePause(piece));
          if (await inbound() !== before) { deps.log('stop: new private message during bubbles'); break; }
        }
        const r = await deps.fetch('http://127.0.0.1:3000/send_private_msg', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ user_id: Number(OWNER), message: piece }), signal: AbortSignal.timeout(15000),
        });
        const result = await r.json();
        if (!r.ok || result.retcode !== 0 || result.data?.message_id == null) throw Error('QQ delivery unconfirmed; no automatic retry');
        sent++;
        // Account for each confirmed delivery immediately, including partial turns.
        const today = new Date(deps.now()).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
        state.sentToday = (state.day === today ? Number(state.sentToday) || 0 : 0) + (sent === 1 ? 1 : 0);
        state.day = today; state.lastSentAt = deps.now();
        if (sent === 1) state.recent = [...(state.recent ?? []), { text: piece, at: state.lastSentAt }].slice(-5);
        else state.recent[state.recent.length - 1].text = pieces.slice(0, sent).join('\n');
        deps.saveState(state);
        deps.log(`sent: ${piece.slice(0, 100)}`);
      }
      if (generated?.media && await inbound() === before) {
        try {
          const delivered = await api('companion-media', { ...generated.media, context: reply }, 70000);
          if (!sent) {
            const today = new Date(deps.now()).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
            state.sentToday = (state.day === today ? Number(state.sentToday) || 0 : 0) + 1;
            state.day = today; state.lastSentAt = deps.now();
            state.recent = [...(state.recent ?? []), { text: '[图片] ' + String(delivered?.description ?? ''), at: state.lastSentAt }].slice(-5);
            deps.saveState(state);
          }
          deps.log('sent media: ' + generated.media.type);
        } catch (error) { deps.log('media not confirmed: ' + error.message); }
      }
      try { if (sent) await api('companion-record', { reply: pieces.slice(0, sent).join('\n'), ts: state.lastSentAt }); }
      catch (error) { deps.log('record failed: ' + error.message); }
    } catch (error) { deps.log('decision failed: ' + error.message); }
    finally { busy = false; }
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.length > 2) throw Error('Only normal scheduling is supported');
  log('proactive started (5min checks; min 4h idle, 12h cooldown, reply required; max 2/day)');
  const tick = createProactiveTick();
  // Reloading never triggers an immediate outreach.
  setInterval(() => { tick().catch(e => log('tick error: ' + e.message)); }, 5 * 60000);
}
