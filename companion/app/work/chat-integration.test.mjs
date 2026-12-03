import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { conversationGuidance } from '../conversation-guidance.mjs';
import { buildDialogueContext } from '../dialogue-context.mjs';
import { resolveImageIntent } from '../image-intent.mjs';
import { conversationFlow } from '../conversation-flow.mjs';
import { isGalleryInventoryQuery } from '../gallery-context.mjs';
import { finalizeReply, REPLY_POLICY } from '../reply-review.mjs';

globalThis.fetch = () => { throw Error('Live network forbidden'); };
const now = Date.now();
const user = (content, age = 3000) => ({ role: 'user', content, ts: now - age });
const assistant = (content, age = 2000) => ({ role: 'assistant', content, ts: now - age, replyPolicy: REPLY_POLICY });
const offer = [user('想看图库照片'), assistant('换张海边的图片，好吗？')];
const noModel = () => { throw Error('No model needed for an explicit action'); };
const facts = { state: 'available', total: 355, understood: 355, checkedAt: now };

test('a count-only question after an offer answers measured inventory without sending or confirming', async () => {
  const text = '图库到底有多少张照片？';
  const before = JSON.stringify(offer);
  const intent = await resolveImageIntent(text, offer, { now, model: noModel });
  assert.equal(intent.photo, false);
  const reply = await finalizeReply('图库只有3张照片', { user: text, history: offer, galleryFacts: facts }, noModel);
  assert.match(reply.text, /355/);
  assert.equal(JSON.stringify(offer), before);
});

test('a combined inventory question and explicit gallery selection keeps the requested action', async () => {
  for (const text of ['图库有多少张？挑一张海边的给我看看', '图库有多少照片，选一张让我看看']) {
    assert.equal(isGalleryInventoryQuery(text, offer), false, text);
    const intent = await resolveImageIntent(text, offer, { now, model: noModel });
    assert.equal(intent.photo, true, text);
    assert.equal(intent.generate, false);
    assert.equal(intent.qzone, false);
  }
});

test('discussing or refusing selection while asking a count does not authorize image delivery', async () => {
  for (const text of ['图库有多少张？不用挑一张给我看看', '图库有多少张？“挑一张给我看看”是什么意思']) {
    const intent = await resolveImageIntent(text, offer, { now, model: noModel });
    assert.equal(intent.photo, false, text);
    assert.equal(intent.generate, false);
  }
});

test('topic boundaries isolate image confirmations while a new explicit image request still works', async () => {
  const history = [...offer, user('先聊别的，聊电影', 1500), assistant('可以聊喜剧', 1000)];
  const before = JSON.stringify(history);
  for (const text of ['可以', '还有没有', '我看看']) {
    assert.equal((await resolveImageIntent(text, history, { now, model: noModel })).photo, false);
    const context = buildDialogueContext([...history, user(text, 0)], now, 60, REPLY_POLICY);
    assert.doesNotMatch(context.messages.map(m => m.content).join('\n'), /想看图库照片|海边/);
    assert.match(context.note, /不是现在要补做的任务/);
  }
  assert.equal((await resolveImageIntent('再发张照片', history, { now, model: noModel })).photo, true);
  assert.equal(JSON.stringify(history), before);
});

test('confirmed gallery choice survives guidance and context construction without duplicate execution', async () => {
  const intent = await resolveImageIntent('可以', offer, { now, model: noModel });
  assert.equal(intent.photo, true);
  assert.match(intent.selectionRequest, /海边/);
  const history = [...offer, { ...user('可以', 500), imageRequest: { state: 'sent', receipt: { messageId: 123 } } }];
  assert.match(conversationFlow('可以', [...offer, user('可以', 0)]).note, /不重新询问/);
  assert.equal((await resolveImageIntent('可以', history, { now, model: noModel })).photo, false);
  assert.match(buildDialogueContext(history, now, 60, REPLY_POLICY).note, /图片/);
});

test('temporary reply guidance and a topic switch retain lasting preferences without reviving image actions', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-integration-'));
  t.after(() => {
    const relative = path.relative(fs.realpathSync(os.tmpdir()), fs.realpathSync(root));
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const guide = (text, history = []) => conversationGuidance('111111', text, root, { now, history });
  guide('以后回复简短点');
  const file = path.join(root, '111111', 'reply-preferences.json');
  const before = fs.readFileSync(file, 'utf8');
  const history = [...offer, user('这次回复详细点', 1500), assistant('好', 1000), user('先聊别的，聊电影', 500)];
  assert.match(guide('这次回复详细点'), /"scope":"turn"/);
  assert.match(guide('可以', history), /以后回复简短点/);
  assert.doesNotMatch(guide('可以', history), /这次回复详细点/);
  assert.equal((await resolveImageIntent('可以', history, { now, model: noModel })).photo, false);
  assert.equal(conversationGuidance('222222', '你好', root, { now }), '');
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});
