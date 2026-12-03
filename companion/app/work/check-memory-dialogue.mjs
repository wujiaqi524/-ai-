import assert from 'node:assert/strict';
import { mergeOwnerDialogue, generateMemoryDraft } from '../memory-dialogue.mjs';
globalThis.fetch = () => { throw new Error('Live network forbidden'); };
const page = [
  { role: 'user', content: '我喜欢蓝色', ts: 1 },
  { role: 'assistant', content: '知道啦', ts: 2 },
  { role: 'user', content: '（系统提示：写一条说说）', ts: 3 },
  { role: 'assistant', content: '这不是私聊内容', ts: 4 },
  { role: 'user', content: '不用过度关心', ts: 5 },
];
const qq = [page[4], { role: 'assistant', content: '不会一直催你的', ts: 6 }, { role: 'user', content: '我在做小鲸鱼', ts: 7 }];
const merged = mergeOwnerDialogue([page, qq]);
assert.deepEqual(merged.map((item) => item.ts), [1, 2, 5, 6, 7]);
assert.ok(!merged.some((item) => item.content.includes('系统') || item.content.includes('不是私聊')));
assert.equal(mergeOwnerDialogue([page, qq], 2).length, 2);
let inspected = false;
const reply = await generateMemoryDraft(async function* (request) {
  inspected = true;
  assert.ok(request.system.includes('助手说过的内容不能当作用户事实'));
  assert.ok(request.system.includes('喜欢蓝色'));
  assert.equal(request.messages[0].content[0].text, '用户亲口说：不用过度关心');
  yield { type: 'text-delta', text: '<think>hidden</think>[相处]\n- 不用过度关心' };
}, { provider: 'isolated' }, '用户亲口说：不用过度关心', ['喜欢蓝色']);
assert.ok(inspected);
assert.equal(reply, '[相处]\n- 不用过度关心');
console.log('PASS: own histories only, chronological merge, duplicate removal, system-task pair filtering, retained real QQ conversation and nonpersisted memory draft; no live requests or writes');
