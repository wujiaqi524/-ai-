import assert from 'node:assert/strict';
import fs from 'node:fs';
import { conversationFlow } from '../conversation-flow.mjs';
import { buildDialogueContext } from '../dialogue-context.mjs';
import { reviewReply, finalizeReply, REPLY_POLICY } from '../reply-review.mjs';
import { createPersonalityEngine } from '../agentsoul/vendor/lib/personality.js';
import { resolveConfig } from '../agentsoul/vendor/lib/config.js';

globalThis.fetch = () => { throw Error('Offline checks: network prohibited'); };
// Synthetic fixtures only; never insert these into any actual chat history.
const history = [
  { role: 'user', content: '我想去看展', ts: 1000 },
  { role: 'assistant', content: '旧版套话', ts: 2000, replyPolicy: 'qq-natural-20261027d' },
  { role: 'user', content: '嗯嗯\n换个话题', ts: 3000 },
];
const before = JSON.stringify(history);
for (const input of ['换个话题', '嗯嗯\n换个话题', '我们换一个话题吧', '聊点别的', '不聊这个了', '换个话题，聊聊颜色']) {
  const flow = conversationFlow(input, history);
  assert.equal(flow.allowExpand, true);
  assert.ok(flow.note.includes('内容不同'));
}
for (const input of ['不要换个话题', '不想换话题', '这部电影里有人说换个话题', '这是什么话题']) {
  assert.ok(!conversationFlow(input, history).note.includes('明确要求换话题'));
}
assert.ok(conversationFlow('我准备下周去看展').note.includes('尚未发生'));
assert.ok(conversationFlow('我不是说我还没出门吗').note.includes('最新的原话'));
assert.equal(conversationFlow('晚安', history).allowExpand, false);
assert.equal(conversationFlow('[图片]', history).allowExpand, false);
const prepared = buildDialogueContext(history, 3000, 60, REPLY_POLICY);
assert.ok(!prepared.messages.some(m => m.role === 'assistant'));
assert.equal(prepared.messages.at(-1).content, '嗯嗯\n换个话题');
assert.equal(JSON.stringify(history), before);
assert.equal(reviewReply('中间留点空档喝口水', { user: '我准备出去玩' }).ok, false);
assert.equal(reviewReply('中间留点空档喝口水', { user: '运动后要注意什么' }).ok, true);
assert.equal(reviewReply('好呀', { user: '嗯嗯' }).ok, true);
let calls = 0;
const repaired = await finalizeReply('中间留点空档喝口水', { user: '我准备出去玩' }, async () => {
  calls++; return '我偏爱能慢慢逛的地方';
});
assert.equal(calls, 1);
assert.equal(repaired.text, '我偏爱能慢慢逛的地方');
const personality = createPersonalityEngine({
  config: resolveConfig({ path: 'E:/NimuQDock-dsh/companion/app/agentsoul/shared' }),
  logger: { warn: () => {} },
});
try {
  const soul = personality.load('SOUL.md');
  assert.ok(soul.includes('尚未发生') || soul.includes('不代表已经做过'));
  assert.ok(soul.includes('内容不同的新话头'));
  assert.ok(soul.includes('气泡只是排版'));
} finally { personality.closeWatchers(); }
const backup = 'E:/NimuQDock-dsh/companion/app/backup/natural-dialogue-20261027-143539';
for (const file of ['conversation-flow.mjs', 'reply-review.mjs', 'agentsoul/shared/SOUL.md']) {
  assert.ok(fs.existsSync(`${backup}/${file}`));
}
console.log('PASS: topic switches, negated switches, planned actions, corrections, closings, image handling, old-style exclusion without history mutation, advice exemption, one repair, shared persona loading, backups. Offline only; no QQ sends or model calls.');
