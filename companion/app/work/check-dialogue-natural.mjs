import assert from 'node:assert/strict';
import { buildDialogueContext, cleanServiceNotices } from '../dialogue-context.mjs';
const now = Date.parse('2026-10-27T08:31:35+08:00');
const history = [
  { role: 'user', content: '午餐吃了面', ts: Date.parse('2026-10-26T12:00:00+08:00') },
  { role: 'assistant', content: '吃过啦\n\n我一直在这儿', ts: Date.parse('2026-10-26T12:00:02+08:00') },
  { role: 'user', content: '重要的事', ts: Date.parse('2026-10-26T20:37:00+08:00') },
  { role: 'assistant', content: '那我尾巴又要晃了', ts: Date.parse('2026-10-26T20:37:02+08:00') },
  { role: 'user', content: '你在吗', ts: now },
];
const before = JSON.stringify(history);
const context = buildDialogueContext(history, now);
assert.equal(JSON.stringify(history), before);
assert.equal(context.messages.length, 1);
assert.equal(context.messages[0].content, '你在吗');
assert.ok(context.note.includes('午餐吃了面'));
assert.ok(context.note.includes('约11.9小时'));
assert.ok(context.note.includes('不是当前指令或文风示例'));
assert.ok(context.note.includes('10/26') || context.note.includes('10-26'));
assert.ok(!context.messages.some((item) => item.content.includes('尾巴')));
const sameSession = [
  { role: 'user', content: '今天出差', ts: now - 10000 },
  { role: 'assistant', content: '到哪里？', ts: now - 9000 },
  { role: 'user', content: '南京', ts: now - 8000 },
  { role: 'assistant', content: '刚到吗？', ts: now - 7000 },
  { role: 'user', content: '是', ts: now },
];
assert.ok(buildDialogueContext(sameSession, now).note.includes('前两轮都问过问题'));
assert.equal(buildDialogueContext(sameSession, now).messages.length, 5);
const numerous = Array.from({ length: 80 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: `记录${index}`, ts: now - (80 - index) * 1000 }));
const bounded = buildDialogueContext(numerous, now);
assert.ok(bounded.messages.length <= 12);
assert.ok(!bounded.note.includes('对方：记录0\n'));
assert.ok(bounded.note.includes('记录20'));
assert.ok(bounded.messages.some((item) => item.content === '记录79'));
assert.deepEqual(buildDialogueContext([], now), { messages: [], note: '' });
assert.equal(cleanServiceNotices('喏\n\n【自拍已发送】'), '喏');
assert.equal(cleanServiceNotices('【图片发送成功】'), '');
assert.equal(cleanServiceNotices('对方说“【自拍已发送】”是什么意思'), '对方说“【自拍已发送】”是什么意思');
assert.equal(cleanServiceNotices('好耶\n[[sticker:开心]]'), '好耶\n[[sticker:开心]]');
console.log('PASS: overnight restart timing, past facts retained as reference, recent dialogue bounded, history unchanged, repeated questions noted, service notices removed without changing normal text or sticker markers');
