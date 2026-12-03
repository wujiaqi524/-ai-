import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createQqTurns } from '../qq-turns.mjs';
import { conversationGuidance } from '../conversation-guidance.mjs';
import { createQzoneTick } from '../qzone.mjs';
import { generateQzonePlan } from '../qzone-draft.mjs';
import { reviewReply } from '../reply-review.mjs';
import { createProactiveTick } from '../proactive.mjs';
globalThis.fetch = () => { throw Error('Live calls forbidden'); };
const turns = createQqTurns();
const rev1 = turns.receive('a'), token = turns.start('a', rev1);
turns.receive('b'); assert.equal(token.signal.aborted, false);
const rev2 = turns.receive('a'); assert.equal(token.signal.aborted, true);
assert.equal(turns.enqueue('a', { text: 'B', incomingRevision: rev2 }), true);
assert.equal(turns.enqueue('a', { text: 'A', incomingRevision: rev1 }), false);
assert.equal(turns.take('a').text, 'A\nB');
let resolveImage;
const image = new Promise(r => { resolveImage = r; });
turns.prepare('a', image); let ready = false;
const waiting = turns.ready('a').then(() => { ready = true; });
await Promise.resolve(); assert.equal(ready, false); resolveImage(); await waiting; assert.equal(ready, true);
const temp = fs.mkdtempSync('E:/NimuQDock-dsh/companion/app/work/guide-test-');
try {
  assert.ok(conversationGuidance('905475544', '你以后不要老是反问我，语气自然点', temp).includes('不要老是反问'));
  assert.ok(conversationGuidance('905475544', '你好', temp).includes('语气自然点'));
  assert.equal(conversationGuidance('3334959535', '你好', temp), '');
} finally { assert.ok(path.resolve(temp).toLowerCase().startsWith('e:\\nimuqdock-dsh\\companion\\app\\work\\')); fs.rmSync(temp, { recursive: true }); }
let fetches = 0;
await createQzoneTick({ now: () => 10_000_000, readState: () => ({ lastPostAt: 9_999_999 }), readRequest: () => null, log() {}, fetch: async () => { fetches++; return { ok: true, json: async () => ({ ok: true, value: { reply: '[skip]' } }) }; } })();
assert.equal(fetches, 1); // No clock gate even one millisecond after a prior post.
await assert.rejects(() => generateQzonePlan(async function* () { yield { type: 'text-delta', text: JSON.stringify({ reply: '头顶的呆毛又弹起来了', imageMode: 'portrait' }) }; }, {}, '', { themes: ['猫咪与可爱的小动物'] }), /unrelated/);
await assert.rejects(() => generateQzonePlan(async function* () { yield { type: 'text-delta', text: JSON.stringify({ reply: '小猫好可爱', imageMode: 'none' }) }; }, {}, '', { themes: ['猫咪与可爱的小动物'] }), /requires a picture/);
assert.equal(reviewReply('物理'.repeat(80), { user: '那你讲讲' }).ok, true);
let mediaCalls = 0, savedMedia;
await createProactiveTick({ readState: () => ({}), saveState: s => { savedMedia = s; }, log() {},
  fetch: async url => {
    if (url.endsWith('/chat-history')) return { ok: true, json: async () => ({ ok: true, value: { messages: [{ role: 'user', ts: 1 }, { role: 'assistant', ts: 2 }] } }) };
    if (url.endsWith('/companion-draft')) return { ok: true, json: async () => ({ ok: true, value: { reply: '', media: { type: 'portrait' } } }) };
    assert.ok(url.endsWith('/companion-media')); mediaCalls++;
    return { ok: true, json: async () => ({ ok: true, value: { description: '已选择的角色图片' } }) };
  },
})();
assert.equal(mediaCalls, 1); assert.equal(savedMedia.sentToday, 1);
console.log('PASS: recipient-specific cancellation/queued coalescing/image readiness, durable isolated conversational corrections, no QZone clock gate, no unrelated/text-only posts, explanation length accepted; no live calls');
