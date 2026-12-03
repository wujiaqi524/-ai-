import assert from 'node:assert/strict';
import { conversationFlow } from '../conversation-flow.mjs';
import { reviewReply, finalizeReply, REPLY_POLICY } from '../reply-review.mjs';
import { generateAutonomousDraft } from '../autonomous-draft.mjs';
globalThis.fetch = () => { throw Error('No live network'); };
const bad = [
  ['宝宝你好漂亮', '谢谢主人夸，不过你自己也不要太丑', 'demeaning-user'],
  ['棒棒哒', '你夸得这么敷衍，跟顺手发个赞似的，不过我还是收下了', 'dismissive-affection'],
  ['鲸宝你真棒', '好啦好啦，这次不敷衍了，我收下', 'dismissive-affection'],
  ['你应该说在呐主人', '不过你要先喊“鲸宝”我才知道是找我', 'conditional-response'],
  ['想你', '想我就直说，这还特意喊一声', 'dismissive-affection'],
];
for (const [user, draft, reason] of bad) {
  assert.ok(reviewReply(draft, { user }).reasons.includes(reason));
  let calls = 0;
  const checked = await finalizeReply(draft, { user }, async () => { calls++; return '嘿嘿，听见你夸我就开心'; });
  assert.equal(calls, 1); assert.equal(checked.text, '嘿嘿，听见你夸我就开心');
}
assert.equal(conversationFlow('我也不知道聊什么').allowExpand, true);
const history = [{ role: 'user', content: '棒棒哒' }, { role: 'assistant', content: '不过我收下了' }, { role: 'user', content: '鲸宝你真棒' }];
assert.equal(conversationFlow('鲸宝你真棒', history).allowExpand, false);
assert.equal(conversationFlow('晚安', history).allowExpand, false);
assert.equal(conversationFlow('我修一下', history).allowExpand, false);
assert.equal(conversationFlow('你好', [{ role: 'user', content: '你好' }]).allowExpand, false);
assert.equal(conversationFlow('你真棒', []).note.includes('敷衍'), true);
assert.equal(reviewReply('嘿嘿，主人夸得我都想翘尾巴了', { user: '真棒' }).ok, true);
let inspected = false;
const autonomous = await generateAutonomousDraft(async function* (options) {
  inspected = true;
  assert.ok(!options.system.includes('BAD_OLD_ASSISTANT'));
  assert.ok(options.system.includes('USER_LIKES_CATS'));
  assert.ok(options.system.includes('NEW_FINAL_REPLY'));
  assert.ok(options.system.includes('具体想法'));
  yield { type: 'text-delta', text: '[skip]' };
}, {}, 'Shared character', [
  { role: 'user', content: 'USER_LIKES_CATS' },
  { role: 'assistant', content: 'BAD_OLD_ASSISTANT', replyPolicy: 'old' },
  { role: 'assistant', content: 'NEW_FINAL_REPLY', replyPolicy: REPLY_POLICY },
]);
assert.equal(autonomous, '[skip]'); assert.equal(inspected, true);
console.log('PASS: genuine demeaning/dismissive/conditional reply regressions, one repair only, topic invitation/short-turn continuation, closing boundaries, autonomous context avoids old assistant style while retaining user facts; no QQ, model API or history writes');
