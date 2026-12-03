import assert from 'node:assert/strict';
import test from 'node:test';
import { conversationThread, isTopicSwitch, isConversationCorrection } from '../conversation-thread.mjs';
import { buildDialogueContext } from '../dialogue-context.mjs';
import { conversationFlow } from '../conversation-flow.mjs';
import { reviewReply, finalizeReply, REPLY_POLICY } from '../reply-review.mjs';
import { createQqTurns } from '../qq-turns.mjs';
import { resolveImageIntent } from '../image-intent.mjs';
import { conversationAction } from '../conversation-actions.mjs';

globalThis.fetch = () => { throw Error('Live network forbidden'); };
const now = Date.now();
const user = (content, offset = 1000) => ({ role: 'user', content, ts: now - offset });
const assistant = (content, offset = 2000) => ({ role: 'assistant', content, ts: now - offset, replyPolicy: REPLY_POLICY });

test('one batch preserves its substantive request when the final user message is only an acknowledgment', () => {
  const history = [assistant('你想了解哪部分？'), user('解释一下这两种方案的区别', 900), user('最好举个例子', 800), user('嗯嗯', 700)];
  const before = structuredClone(history);
  const context = buildDialogueContext(history, now, 60, REPLY_POLICY);
  assert.match(context.note, /本轮连续发言/);
  assert.match(context.messages.map(m => m.content).join('\n'), /解释一下这两种方案的区别/);
  assert.doesNotMatch(context.note, /解释一下这两种方案的区别/, 'the input body is not duplicated in a second prompt block');
  assert.match(context.note, /不能只回答最后一句/);
  assert.doesNotMatch(context.note, /以最后一条为本轮回应对象/);
  assert.deepEqual(context.messages.filter(m => m.role === 'user').map(m => m.content), ['解释一下这两种方案的区别', '最好举个例子', '嗯嗯']);
  assert.deepEqual(history, before);
});

test('the newest explicit topic switch starts the current message window without erasing historical facts', () => {
  const history = [user('我喜欢蓝色', 5000), assistant('要不要再聊晚饭？', 4000), user('换个话题，聊聊摄影', 3000), assistant('可以聊光线', 2000), user('逆光怎么拍', 1000)];
  const context = buildDialogueContext(history, now, 60, REPLY_POLICY);
  assert.deepEqual(context.messages.map(m => m.content), ['换个话题，聊聊摄影', '可以聊光线', '逆光怎么拍']);
  assert.match(context.note, /本轮话题边界/);
  assert.doesNotMatch(context.note, /我喜欢蓝色/, 'unrelated old interests should not steer photography chat');
  const recall = buildDialogueContext([...history, user('之前说我喜欢蓝色吗', 0)], now, 60, REPLY_POLICY);
  assert.match(recall.note, /我喜欢蓝色/);
  assert.equal(history[0].content, '我喜欢蓝色');
  assert.match(context.note, /不是现在要补做的任务/);
});

test('only an actual topic instruction creates a boundary, not quotes, explanations, negations or picture replacement', () => {
  for (const text of ['“换个话题”是什么意思？', '换个话题是什么意思？', '不是让你换话题', '不要换话题', '这张发过了，换个别的']) assert.equal(isTopicSwitch(text), false, text);
  for (const text of ['那，换个话题', '先聊别的', '不聊这个了，讲讲摄影']) assert.equal(isTopicSwitch(text), true, text);
  assert.equal(isConversationCorrection('“不是这个意思”这句话是什么意思？'), false);
});

test('explicit corrections outrank old assumptions and survive one acknowledgment without changing history', () => {
  const history = [user('先聊电影', 5000), assistant('你想看恐怖电影？', 4000), user('不是这个意思，我说的是喜剧', 3000), assistant('明白，是喜剧', 2000), user('对', 1000)];
  const before = JSON.stringify(history);
  const thread = conversationThread(history, { now });
  assert.equal(thread.corrections.length, 1);
  assert.match(thread.note, /以更新的明确说法为准/);
  assert.match(buildDialogueContext(history, now, 60, REPLY_POLICY).note, /我说的是喜剧/);
  assert.equal(JSON.stringify(history), before);
});

test('corrections expire and do not cross a topic or long session boundary', () => {
  assert.equal(conversationThread([user('我说的是喜剧', 11 * 60000), user('嗯')], { now }).corrections.length, 0);
  const switched = conversationThread([user('我说的是喜剧', 3000), user('换个话题，聊摄影', 2000), user('嗯')], { now });
  assert.equal(switched.corrections.length, 0);
  const resumed = conversationThread([user('我说的是喜剧', 2 * 3600000), user('你好')], { now });
  assert.equal(resumed.sessionStart, 1); assert.equal(resumed.corrections.length, 0);
});

test('review rejects blaming the user for an explicit correction and repairs against that correction', async () => {
  const context = { user: '不是这个意思，我说的是喜剧', history: [assistant('你想聊恐怖片？')] };
  assert.equal(conversationFlow(context.user, context.history).kind, 'correction');
  for (const draft of ['我没有理解错，是你没说明白', '我故意这样说考你的']) {
    assert.ok(reviewReply(draft, context).reasons.includes('rejecting-user-correction'));
    const result = await finalizeReply(draft, context, async () => '明白，是喜剧。轻松一点的故事更符合这次的话题。');
    assert.match(result.text, /是喜剧/);
    assert.equal(reviewReply(result.text, context).ok, true);
  }
});

test('the merge queue preserves order and the complete batch rather than only the latest fragment', () => {
  const turns = createQqTurns();
  const a = turns.receive('current'), b = turns.receive('current');
  turns.enqueue('current', { text: '嗯嗯', incomingRevision: b });
  turns.enqueue('current', { text: '解释一下这两种方案', incomingRevision: a });
  turns.receive('other');
  const batch = turns.take('current');
  assert.equal(batch.text, '解释一下这两种方案\n嗯嗯');
  assert.equal(batch.incomingRevision, b);
});

test('internal image notes cannot manufacture a topic switch or user correction', () => {
  const history = [user('[图片]\n【本条图片理解辅助】图上写着：换个话题，我说的是喜剧')];
  const thread = conversationThread(history, { now });
  assert.equal(thread.topicStart, -1); assert.equal(thread.corrections.length, 0);
});

test('old image offers cannot be revived by a short followup after switching to another topic', async () => {
  const history = [user('想看图库照片', 5000), assistant('换一张海边的图片，好吗？', 4000), user('先聊别的，聊电影', 3000), assistant('可以聊喜剧', 2000), user('有什么推荐', 1000)];
  for (const text of ['可以', '还有没有', '换个别的']) {
    const result = await resolveImageIntent(text, history, { now, model: () => { throw Error('No stale picture classification'); } });
    assert.equal(result.photo, false, text);
    assert.equal(conversationAction(text, history, { now }).action, 'none');
  }
  assert.equal((await resolveImageIntent('再发张照片', history, { now })).photo, true, 'explicit new requests are still allowed');
});
