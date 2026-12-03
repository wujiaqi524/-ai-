// Sanitized historical wording; synthetic timestamps and delivery proof.
// No production history, model or QQ access. Run manually for record review.
import assert from 'node:assert/strict';
import { resolveImageIntent } from '../image-intent.mjs';
import { finalizeReply } from '../reply-review.mjs';
import { resolveImageReplyState } from '../image-reply-state.mjs';

globalThis.fetch = () => { throw Error('Live network disabled'); };
const now = Date.now();
const receipt = { messageId: 123, description: '蓝发角色坐在桌前看电脑', confirmedAt: now - 2500 };
const history = [
  { role: 'user', content: '发张照片', ts: now - 3000, imageRequest: { state: 'sent', receipt } },
  { role: 'assistant', content: '好呀，给你找张没发过的', ts: now - 2000, deliveryReceipts: [{ type: 'image', ...receipt }] },
];
const before = JSON.stringify(history);
const noModel = () => { throw Error('No model expected for known cases'); };
let checked = 0;
for (const text of ['这是？', '你看不到吗', '你自己要发的你不知道是什么吗']) {
  const intent = await resolveImageIntent(text, history, { now, model: noModel });
  assert.equal(intent.photo, false); assert.equal(intent.observation, true); checked++;
}
const next = await resolveImageIntent('再来一个', history, { now, model: noModel });
assert.equal(next.photo, true); assert.equal(next.generate, false); checked++;
const count = await resolveImageIntent('图库有很多啊', history, { now, model: noModel });
assert.equal(count.photo, false);
const answer = await finalizeReply('翻了下图库，最近能发的好像就这几张，这张确实发过啦。要不去画张新的？', {
  user: '图库有很多啊', history, galleryFacts: { state: 'available', total: 355, understood: 355, checkedAt: now },
}, noModel);
assert.match(answer.text, /355/); checked++;
const state = resolveImageReplyState({ history });
const reply = await finalizeReply('我是按图库里的文字描述挑的，不是真拿眼睛看，所以每次是哪张也得等记录出来', {
  user: '你看不到吗', history, imageState: state,
}, noModel);
assert.doesNotMatch(reply.text, /等记录出来/); assert.match(reply.text, /桌前|电脑/); checked++;
assert.equal(JSON.stringify(history), before);
console.log(`PASS: ${checked} historical cases; synthetic fixtures only; no live model, QQ or history writes.`);
