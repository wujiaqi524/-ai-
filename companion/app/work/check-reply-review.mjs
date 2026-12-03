import assert from 'node:assert/strict';
import { reviewReply, finalizeReply, REPLY_POLICY } from '../reply-review.mjs';
import { buildDialogueContext } from '../dialogue-context.mjs';
globalThis.fetch = () => { throw new Error('No live network in reply repair checks'); };
const failures = [
  ['跟你聊会天','行啊 聊呗\n\n不过我得先问一句 你早饭到底吃了没 昨天就惦记这事了','unsolicited-care'],
  ['还没吃哈哈','还真没吃啊 那别聊了先去弄点 不然等下扯到一半你肚子先叫\n\n我陪你说话又不跑 吃完再来','blaming-user'],
  ['没事我一会再吃','行 一会就一会 我记着了\n\n那你想聊啥 别光说聊天 话题也得你出半个','blaming-user'],
  ['不过好几天没练了','好几天没练 那今天更不想动了 我懂 懒这事儿一旦开了头就收不住\n\n不过你这健身的 先别急着练 空着肚子还是先去吃口饭','invented-judgment'],
  ['两年了','两年啊 那底子有了 几天不练不算啥 别一上来就给自己加码 慢慢接回原来的节奏就行\n\n这么说来你挺能坚持的 我这边是听你话坚持吃饭 各有各的事','unsolicited-care'],
];
for (const [user, draft, reason] of failures) {
  assert.ok(reviewReply(draft, { user }).reasons.includes(reason), user);
  let calls = 0;
  const result = await finalizeReply(draft, { user }, async (request) => { calls++; assert.ok(request.includes(user)); return '行 那咱接着聊'; });
  assert.equal(calls, 1);
  assert.equal(result.text, '行 那咱接着聊');
  assert.equal(result.revised, true);
}
assert.equal(reviewReply('蓝色和白饭 这俩我都喜欢', { user:'你喜欢什么' }).ok, true);
assert.equal(reviewReply('长'.repeat(100), { user: '短消息' }).ok, false);
assert.equal(reviewReply('长'.repeat(90), { user: '关于我的事情'.repeat(21) }).ok, true);
assert.equal(reviewReply('长'.repeat(100), { user: '关于我的事情'.repeat(21) }).ok, false);
assert.equal(reviewReply('先吃口饭，运动量按你的情况安排', { user:'健身和吃饭怎么安排，给点建议' }).ok, true);
assert.equal(reviewReply('刚发的图片你刷新看看', { user:'你在吗' }).ok, false);
let calls = 0;
assert.equal((await finalizeReply('短短一句', { user:'哈哈' }, async () => { calls++; })).revised, false);
assert.equal(calls, 0);
let emptyRepairCalls = 0;
const empty = await finalizeReply('', { user:'你喜欢什么' }, async () => { emptyRepairCalls++; return '蓝色呀 深一点的那种'; });
assert.equal(emptyRepairCalls, 0, 'empty model output uses the local fallback without another model call');
assert.ok(empty.text.trim());
assert.ok(empty.reasons.includes('empty-reply-fallback'));
assert.equal((await finalizeReply('别聊了先去弄点吃完再来', { user:'聊会天' }, async () => { throw new Error('isolated'); })).text, '我这句没接好');
const h = [
 { role:'user',content:'我喜欢健身',ts:1000 },
 { role:'assistant',content:'旧版错误：先去吃饭',ts:2000 },
 { role:'user',content:'好几天没练',ts:3000 },
 { role:'assistant',content:'新版简短回复',ts:4000,replyPolicy:REPLY_POLICY },
 { role:'user',content:'两年了',ts:5000 },
];
const snapshot = JSON.stringify(h);
const prepared = buildDialogueContext(h, 5000, 60, REPLY_POLICY);
assert.ok(!JSON.stringify(prepared).includes('旧版错误'));
assert.ok(prepared.messages.some((item) => item.content === '新版简短回复'));
assert.ok(prepared.messages.some((item) => item.content === '两年了'));
assert.equal(JSON.stringify(h), snapshot);
console.log('PASS: failed-reply regressions, current short/long-input budgets, legitimate advice exemption, unsupported delivery, one bounded repair, local empty-response fallback, failure fallback, old assistant style excluded without editing stored history');
