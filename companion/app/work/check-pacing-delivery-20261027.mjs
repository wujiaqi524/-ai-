import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { firstReplyPause, bubblePause } from '../reply-bubbles.mjs';
import { imageDeliveryContext, recordImageDelivery } from '../image-catalog.mjs';
import { createQqTurns } from '../qq-turns.mjs';
import { createProactiveTick } from '../proactive.mjs';
import { sendQqPrivateImage } from '../../dsh-home/profiles/web/node_modules/dsh-self/lib/qq.js';
globalThis.fetch = () => { throw Error('No live network in pacing checks'); };

assert.equal(firstReplyPause('你好', '欸，你来啦', 1600, () => 0), 0);
assert.equal(firstReplyPause('你好', '欸，你来啦', 12000, () => 0), 0);
assert.ok(firstReplyPause('分享'.repeat(20), '回答'.repeat(20), 0, () => 0) > firstReplyPause('嗯', '嗯哼', 0, () => 0));
assert.ok(firstReplyPause('嗯', '嗯哼', 0, () => 1) > firstReplyPause('嗯', '嗯哼', 0, () => 0));
assert.ok(bubblePause('下一句', () => 0) >= 900);

const dir = fs.mkdtempSync('E:/NimuQDock-dsh/companion/app/work/pacing-delivery-');
try {
  const store = path.join(dir, 'deliveries.json');
  recordImageDelivery('905475544', { description: 'SCOPED_OWNER_IMAGE', messageId: 'owner' }, store);
  recordImageDelivery('3334959535', { description: 'SCOPED_FRIEND_IMAGE', messageId: 'friend' }, store);
  recordImageDelivery('905475544', { description: 'UNCONFIRMED_IMAGE' }, store);
  const owner = imageDeliveryContext('905475544', store);
  assert.ok(owner.includes('SCOPED_OWNER_IMAGE'));
  assert.ok(!owner.includes('SCOPED_FRIEND_IMAGE'));
  assert.ok(!owner.includes('UNCONFIRMED_IMAGE'));
  assert.equal(imageDeliveryContext('2658553103', store), '');
  assert.equal(imageDeliveryContext('../invalid', store), '');
} finally { fs.rmSync(dir, { recursive: true }); }
const confirmed = await sendQqPrivateImage(async () => ({ ok: true, json: async () => ({ retcode: 0, data: { message_id: 123 } }) }), { apiBase: 'http://fixture' }, 1, 'fixture');
assert.equal(confirmed.messageId, 123);
const unconfirmed = await sendQqPrivateImage(async () => ({ ok: true, json: async () => ({ retcode: 0, data: {} }) }), { apiBase: 'http://fixture' }, 1, 'fixture');
assert.equal(unconfirmed.ok, false);

// A newer user message during the first-reply pause must cancel the old draft.
const source = fs.readFileSync('E:/NimuQDock-dsh/companion/dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', 'utf8');
const begin = source.indexOf('    function platformReplyTurn(');
const end = source.indexOf('    async function feishuHandle', begin);
const turns = createQqTurns();
const revision = turns.receive('fixture');
let releasePause, sends = 0, commits = 0;
const context = vm.createContext({
  chatAgents: [{ id: 'fixture' }], chatBusy: new Set(), wxTail: Promise.resolve(), qqTurns: turns,
  console: { log() {} }, Promise, Math, Date,
  setTimeout: (fn, ms) => { if (ms === 150) releasePause = fn; else fn(); },
  firstReplyPause: () => 4500,
  runChatTurn: async () => ({ reply: 'UNSENT_DRAFT', stickers: [], commitReply: () => { commits++; } }),
  sender: async () => { sends++; return { ok: true }; },
  canSpeak: () => false, qqReplyBubbles: s => [s], naturalizeQqPunctuation: s => s, bubblePause: () => 0,
  revision,
});
vm.runInContext(source.slice(begin, end) + '\nplatformReplyTurn("qq", "fixture", "fixture", "fixture", sender, null, null, null, "", null, null, revision);', context);
for (let i = 0; i < 25 && !releasePause; i++) await Promise.resolve();
assert.equal(typeof releasePause, 'function');
turns.receive('fixture');
releasePause();
await vm.runInContext('wxTail', context);
assert.equal(sends, 0); assert.equal(commits, 0);

let deliveries = 0, recorded = '', pauses = 0;
await createProactiveTick({ readState: () => ({}), saveState() {}, log() {}, pause: async () => { pauses++; },
  fetch: async (url, options) => {
    if (url.endsWith('/chat-history')) return { ok: true, json: async () => ({ ok: true, value: { messages: deliveries ? [{ role: 'user', ts: 3 }] : [{ role: 'user', ts: 1 }, { role: 'assistant', ts: 2 }] } }) };
    if (url.endsWith('/companion-draft')) return { ok: true, json: async () => ({ ok: true, value: { reply: '这是一个离线夹具里的第一段内容，不对应任何真实聊天。\n这是另一个离线夹具里的第二段内容，不应该在有新消息后继续发。' } }) };
    if (url.endsWith('/companion-record')) { recorded = JSON.parse(options.body).reply; return { ok: true, json: async () => ({ ok: true, value: {} }) }; }
    deliveries++; return { ok: true, json: async () => ({ retcode: 0, data: { message_id: deliveries } }) };
  },
})();
assert.equal(deliveries, 1); assert.equal(pauses, 1);
assert.ok(recorded.length > 0 && !recorded.includes('第二段内容'));
console.log('PASS: fast replies paced, slow replies not delayed again, old draft cancelled while waiting, proactive bubbles stop for new input, confirmed image IDs required, outgoing image context isolated by recipient. No actual sends or history writes.');
