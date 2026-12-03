import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { conversationAction } from '../conversation-actions.mjs';
import { conversationFlow } from '../conversation-flow.mjs';
import { resolveImageIntent } from '../image-intent.mjs';
import { reviewReply } from '../reply-review.mjs';
import { choosePortrait, NoSuitableImageError } from '../image-catalog.mjs';

globalThis.fetch = () => { throw Error('No live network allowed'); };
const now = Date.now();
const h = [
  { role: 'user', content: '想看图库里的照片', ts: now - 2000 },
  { role: 'assistant', content: '换张海边背景的图片，好吗？', ts: now - 1000 },
];

test('confirmed gallery offer carries its exact choice into execution without another model decision', async () => {
  const intent = await resolveImageIntent('可以', h, { now, model: () => { throw Error('Clear confirmation must not need model'); } });
  assert.equal(intent.photo, true); assert.equal(intent.generate, false);
  assert.match(intent.selectionRequest, /海边背景/);
  assert.equal(conversationAction('可以', h, { now }).phase, 'confirmed');
});

test('confirmation is consumed by an actual request and cannot replay after completion or restart', async () => {
  const history = [...h, { role: 'user', content: '可以', ts: now, imageRequest: { state: 'sent', receipt: { messageId: 123 } } }];
  const action = conversationAction('可以', structuredClone(history), { now });
  assert.equal(action.consumed, true);
  assert.equal((await resolveImageIntent('可以', history, { now, model: () => { throw Error('Do not replay'); } })).photo, false);
});

test('active confirmations keep one job and cancellation or expired offers never execute', async () => {
  const active = await resolveImageIntent('可以', h, { now, active: true });
  assert.equal(active.photo, false); assert.equal(active.keepActive, true);
  assert.equal(conversationAction('算了，不用了', h, { now }).phase, 'cancelled');
  assert.equal(conversationAction('可以', h.map(m => ({ ...m, ts: now - 600000 })), { now }).phase, 'none');
});

test('already-sent feedback requests a replacement and is not interpreted as changing conversation topic', async () => {
  for (const text of ['这个发过了', '这张重复了', '换个别的']) {
    const intent = await resolveImageIntent(text, h, { now, model: () => { throw Error('No model needed'); } });
    assert.equal(intent.photo, true, text);
    assert.equal(conversationFlow(text, h).kind === 'switch', false, text);
  }
  assert.equal(conversationFlow('换个别的', []).kind, 'switch');
});

test('affirming an explanation proposal allows the actual explanation instead of another empty promise', () => {
  const history = [{ role: 'assistant', content: '要不要我给你解释一下这两种方案的区别？', ts: now - 1000 }];
  const answer = '第一种先把完整内容准备好再处理，流程容易检查。第二种边收到边处理，能早点给出部分结果，但需要额外处理打断和失败。具体选择要看你是否需要中途看到结果。';
  assert.equal(conversationFlow('可以', history).kind, 'accepted-offer');
  assert.equal(reviewReply(answer, { user: '可以', history }).reasons.includes('too-long-for-chat'), false);
  assert.ok(reviewReply('好，我给你讲', { user: '可以', history }).reasons.includes('accepted-offer-not-fulfilled'));
});

test('emotional disclosure receives a listening cue, while requested advice can still be useful', () => {
  assert.match(conversationFlow('今天有点烦', []).note, /先具体接住/);
  assert.doesNotMatch(conversationFlow('今天有点烦，给我一点建议', []).note, /不立刻给行动清单/);
  assert.match(conversationFlow('不是这个意思', []).note, /纠正/);
});

test('word-for-word repeated long replies are rejected unless the user asks for repetition', () => {
  const reply = '我在这里陪着你，可以慢慢说，不用着急。';
  const history = [{ role: 'assistant', content: reply, ts: now - 1000 }];
  assert.ok(reviewReply(reply, { user: '嗯', history }).reasons.includes('repeated-reply'));
  assert.equal(reviewReply(reply, { user: '把刚才的原话再说一遍', history }).reasons.includes('repeated-reply'), false);
});

test('recent image hashes exclude renamed duplicates and never force an exhausted pool to repeat', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'conversation-images-'));
  t.after(() => {
    const relative = path.relative(fs.realpathSync(os.tmpdir()), fs.realpathSync(root));
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    for (const name of fs.readdirSync(root)) fs.unlinkSync(path.join(root, name));
    fs.rmdirSync(root);
  });
  const files = ['old.png', 'renamed.png', 'fresh.png'].map(name => path.join(root, name));
  const catalog = {};
  for (const [index, file] of files.entries()) {
    fs.writeFileSync(file, 'fixture'); const stat = fs.statSync(file);
    catalog[file] = { stamp: `${stat.size}:${stat.mtimeMs}`, sha256: index < 2 ? 'same-bytes' : 'new-bytes', description: index < 2 ? '旧图片' : '海边的新图片' };
  }
  const catalogFile = path.join(root, 'catalog.json'); fs.writeFileSync(catalogFile, JSON.stringify(catalog));
  const result = await choosePortrait('换个别的', files, { previous: [files[0]], allowReuse: false, catalogFile,
    model: async messages => { const { choices } = JSON.parse(messages[1].content); assert.equal(choices.length, 1); return JSON.stringify({ id: choices[0].id }); },
  });
  assert.equal(result.file, files[2]);
  await assert.rejects(choosePortrait('换个别的', files.slice(0, 2), { previous: [files[0]], allowReuse: false, catalogFile,
    model: () => { throw Error('Exhausted pool must not call model'); },
  }), NoSuitableImageError);
});
