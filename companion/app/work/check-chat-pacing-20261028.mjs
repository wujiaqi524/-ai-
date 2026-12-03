import { createTurnTiming } from '../turn-budget.mjs';
import { createChatScheduler } from '../chat-scheduler.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { qqReplyBubbles, firstReplyPause, bubblePause, deliverReplyBubbles } from '../reply-bubbles.mjs';
import { createQqTurns } from '../qq-turns.mjs';
import { createProactiveTick } from '../proactive.mjs';
globalThis.fetch = () => { throw Error('No actual transport in pacing checks'); };
assert.equal(qqReplyBubbles('这是一段连贯的合成回复，意思可以一口气说完，不应被切成好几条碎消息。').length, 1);
assert.deepEqual(qqReplyBubbles('甲'.repeat(35) + '\n' + '乙'.repeat(35)), ['甲'.repeat(35) + '，' + '乙'.repeat(35)], 'soft line breaks in casual prose join with punctuation');
assert.deepEqual(qqReplyBubbles('甲'.repeat(35) + '\n\n' + '乙'.repeat(35)), ['甲'.repeat(35) + '\n' + '乙'.repeat(35)], 'extra blank lines collapse to a single paragraph break');
assert.deepEqual(qqReplyBubbles('甲'.repeat(40) + '\n' + '乙'.repeat(40)), ['甲'.repeat(40) + '，' + '乙'.repeat(40)], 'casual prose stays together without an arbitrary newline');
assert.deepEqual(qqReplyBubbles('甲'.repeat(90) + '\n\n' + '乙'.repeat(90)), ['甲'.repeat(90), '乙'.repeat(90)], 'intentional paragraphs exceeding the budget split at their boundary');
assert.equal(firstReplyPause('嗯', '嗯～', 12000, () => 0), 0);
assert.ok(firstReplyPause('嗯', '好呀', 0, () => 0) < 1000, 'brief acknowledgment should not receive a long artificial wait');
assert.equal(firstReplyPause('嗯', '好呀', 1500, () => 0), 0, 'generation time already counts toward brief response pacing');
assert.equal(firstReplyPause('合成问题'.repeat(10), '合成回复'.repeat(12), 0, () => 0), 0, 'long first replies also send without an artificial wait');
assert.ok(bubblePause('第二段合成回复', () => 0) !== bubblePause('第二段合成回复', () => 0.8));
assert.ok(Math.abs(bubblePause('长'.repeat(80), () => 0) - bubblePause('长'.repeat(80), () => 1)) >= 500, 'long bubbles retain jitter after the typing delay reaches its cap');
const source = fs.readFileSync('E:/NimuQDock-dsh/companion/dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', 'utf8');
const begin = source.indexOf('    function platformReplyTurn('), end = source.indexOf('    async function feishuHandle', begin);
for (const scenario of ['interrupted-first-wait', 'interrupted', 'second-failed', 'complete']) {
  const turns = createQqTurns(), revision = turns.receive('fixture');
  const sent = [], committed = [];
  let waitSteps = 0;
  const context = vm.createContext({ createTurnTiming, chatAgents: [{ id: 'fixture' }], chatBusy: new Set(), chatScheduler: createChatScheduler(), qqTurns: turns, console: { log() {} }, Promise, Math, Date, setTimeout: (fn, ms) => { waitSteps++; if (scenario === 'interrupted-first-wait' && ms > 0) turns.receive('fixture'); fn(); }, firstReplyPause: () => scenario === 'interrupted-first-wait' ? 5000 : 0,
    runChatTurn: async () => ({ reply: 'FULL_UNCONFIRMED_DRAFT', stickers: [], commitReply: text => committed.push(text) }),
    sender: async piece => { sent.push(piece); if (scenario === 'interrupted') turns.receive('fixture'); return scenario === 'second-failed' && sent.length === 2 ? { ok: false, state: 'failed' } : { ok: true, state: 'sent', messageId: sent.length }; }, canSpeak: () => false, qqReplyBubbles: () => ['FIRST', 'SECOND'], naturalizeQqPunctuation: text => text, bubblePause: () => 0,
    deliverReplyBubbles: (pieces, options) => deliverReplyBubbles(pieces, { ...options, pause: async () => {}, delay: () => 0 }), revision,
  });
  vm.runInContext(source.slice(begin, end) + '\nplatformReplyTurn("qq","fixture","fixture","fixture",sender,null,"",null,null,revision);', context);
  await vm.runInContext('chatScheduler.idle()', context);
  if (scenario === 'interrupted-first-wait') {
    assert.equal(sent.length, 0); assert.equal(committed.length, 0);
    assert.equal(waitSteps, 2, 'zero reading wait plus one cancellable pacing slice');
    assert.equal(context.chatBusy.size, 0, 'interrupted wait releases the active turn');
    continue;
  }
  assert.equal(committed.length, 1, scenario);
  assert.equal(committed[0], scenario === 'complete' ? 'FIRST\nSECOND' : 'FIRST', scenario);
  assert.equal(sent.length, scenario === 'interrupted' ? 1 : 2, scenario);
}
let current = true, sendCount = 0;
const interruptedWait = await deliverReplyBubbles(['FIRST', 'SECOND'], { send: async () => { sendCount++; return { ok: true, messageId: sendCount }; }, isCurrent: () => current, pause: async () => { current = false; }, delay: () => 5000 });
assert.equal(sendCount, 1); assert.equal(interruptedWait.superseded, true);

const commitStart = source.indexOf('        const commitReply = (confirmedText = reply, deliveryReceipt = null) => {');
const commitEnd = source.indexOf('        if (!turnGuard) commitReply();', commitStart);
assert.ok(commitStart > 0 && commitEnd > commitStart);
const stored = [], soul = [];
const commitContext = vm.createContext({ createTurnTiming, committed: false, committedRecord: null, turnReceipts: [], reply: 'FIRST\nUNSENT', stickers: [], soulUserId: 'fixture', REPLY_POLICY: 'fixture', qqSoul: { recordReply: (uid, record) => soul.push(record.content) }, hist: stored, chatHists: new Map(), histKey: 'fixture', trimHistory: rows => rows, persistChatHist() {}, mirror: null, life: null, maybeAutoDiary() {}, agent: {}, st: { labels: [], valence: 0 }, now: 0 });
vm.runInContext(source.slice(commitStart, commitEnd) + '\ncommitReply("FIRST");commitReply("SECOND");', commitContext);
assert.equal(stored.length, 1); assert.equal(stored[0].content, 'FIRST'); assert.deepEqual(soul, ['FIRST']);
const recordCase = source.indexOf("case 'companion-record': {");
const recordStart = source.indexOf('                                        const history = chatHists.get(key) ?? [];', recordCase);
const recordEnd = source.indexOf('                                        qqSoul.recordReply(uid, message);', recordStart);
assert.ok(recordCase > 0 && recordEnd > recordStart);
const timelines = new Map([['fixture', [{ role: 'user', content: 'NEW_USER', ts: 300 }, { role: 'assistant', content: 'NEW_REPLY', ts: 400 }]]]);
vm.runInNewContext(source.slice(recordStart, recordEnd), { chatHists: timelines, key: 'fixture', reply: 'EARLIER_CONFIRMED_OUTREACH', body: { ts: 200 }, REPLY_POLICY: 'fixture', trimHistory: rows => rows, persistChatHist() {} });
assert.deepEqual(Array.from(timelines.get('fixture'), item => item.ts), [200, 300, 400]);
assert.equal(timelines.get('fixture')[1].content, 'NEW_USER');

for (const scenario of ['pending-normal', 'changed-passive', 'interrupted-proactive']) {
  let drafted = false, deliveries = 0, recorded = '', saved;
  const first = 'First complete synthetic paragraph with enough content to stay separate. '.repeat(2).trim();
  const second = 'Second synthetic paragraph must remain unsent when new input arrives. '.repeat(2).trim();
  await createProactiveTick({ readState: () => ({}), saveState: value => { saved = structuredClone(value); }, log() {}, pause: async () => {},
    fetch: async (url, options) => {
      if (url.endsWith('/chat-history')) {
        const messages = scenario === 'pending-normal' ? [{ role: 'user', ts: 1 }] : deliveries ? [{ role: 'user', ts: 3 }] : [{ role: 'user', ts: 1 }, { role: 'assistant', ts: scenario === 'changed-passive' && drafted ? 3 : 2 }];
        return { ok: true, json: async () => ({ ok: true, value: { messages } }) };
      }
      if (url.endsWith('/companion-draft')) { drafted = true; return { ok: true, json: async () => ({ ok: true, value: { reply: first + '\n' + second } }) }; }
      if (url.endsWith('/companion-record')) { recorded = JSON.parse(options.body).reply; return { ok: true, json: async () => ({ ok: true }) }; }
      deliveries++; return { ok: true, json: async () => ({ retcode: 0, data: { message_id: deliveries } }) };
    },
  })();
  assert.equal(deliveries, scenario === 'interrupted-proactive' ? 1 : 0, scenario);
  if (scenario === 'pending-normal') assert.equal(drafted, false);
  if (scenario === 'interrupted-proactive') { assert.equal(recorded, first); assert.equal(saved.recent.at(-1).text, first); }
}
console.log('PASS: coherent bubbles and variable elapsed-aware pacing; actual QQ dispatch and history commit contain confirmed text only; interruption cancels remaining bubbles/waits; proactive waits for pending normal reply and discards changed-conversation drafts; partial outreach records actual sent prefix. Mock transport only.');
