import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import { resolveImageReplyState, imageReplyStateContext } from '../image-reply-state.mjs';
import { finalizeReply, reviewReply, repairRequest } from '../reply-review.mjs';

globalThis.fetch = () => { throw Error('Live transport forbidden'); };
const receipt = { messageId: 123, description: '托腮微笑的蓝发角色', ts: 2000 };
const sentHistory = [{ role: 'user', content: '发一张照片看看呢', ts: 1000,
  imageRequest: { state: 'sent', receipt: { ...receipt, confirmedAt: receipt.ts } } }];
const state = resolveImageReplyState({ history: sentHistory });

test('recent false promises and claims of waiting for known picture contents are rejected', async () => {
  const history = [{ role: 'user', content: '发张照片', ts: Date.now() - 1000 }];
  for (const draft of ['好呀，给你找张没发过的', '行，那再给你找张没见过的', '我是按图库里的文字描述挑的，不是真拿眼睛看，所以每次是哪张也得等记录出来']) {
    const user = draft.includes('记录') ? '你自己要发的你不知道是什么吗' : '发张照片';
    const context = { user, history, imageState: state, deliveryConfirmed: true };
    assert.equal(reviewReply(draft, context).ok, false, draft);
    const result = await finalizeReply(draft, context, async () => { throw Error('offline rewrite failed'); });
    assert.equal(reviewReply(result.text, context).ok, true);
    if (draft.includes('记录')) assert.match(result.text, /托腮微笑/);
  }
  assert.equal(reviewReply('根据图片描述，刚才发的是托腮微笑的蓝发角色。', {
    user: '这张是什么', history, imageState: state, deliveryConfirmed: true,
  }).ok, true);
});

test('a confirmed receipt on the same live input overrides its stale polled progress', () => {
  const task = { state: 'sent', jobId: 'same-job', receipt: { ...receipt, confirmedAt: receipt.ts } };
  const activeJob = { jobId: 'same-job', status: { state: 'accepted' }, inputRecord: { message: { imageRequest: task } } };
  const resolved = resolveImageReplyState({ history: sentHistory, activeJob });
  assert.equal(resolved.state, 'sent'); assert.equal(resolved.taskActive, false);
  assert.equal(resolved.latestReceipt.messageId, receipt.messageId);
  assert.equal(resolveImageReplyState({ activeJob: { ...activeJob, jobId: 'different-job' } }).taskActive, true);
});

test('actual wait promises and false denials are rejected after image success', async () => {
  const history = [{ role: 'user', content: '那你现在可以发照片吗', ts: Date.now() - 1000,
    imageRequest: { state: 'sent', receipt: { ...receipt, confirmedAt: Date.now() - 500 } } }];
  for (const draft of ['可以呀，等着，给你来一张', '嗯，这就来', '好嘞，来', '诶，这张好像没发出去，我这边暂时只能打字陪你']) {
    const context = { user: '发吧', history, imageState: state, deliveryConfirmed: true };
    assert.equal(reviewReply(draft, context).ok, false, draft);
    const fixed = await finalizeReply(draft, context, async () => { throw Error('offline rewrite failure'); });
    assert.equal(reviewReply(fixed.text, context).ok, true);
    assert.match(fixed.text, /已经发出/);
  }
  assert.equal(reviewReply('图片已经发出，看看这张～', { user: '发吧', history, imageState: state, deliveryConfirmed: true }).ok, true);
  assert.equal(reviewReply('嗯，这就来', { user: '过来陪我', history: [], imageState: { state: 'none', taskActive: false } }).ok, true);
  assert.equal(reviewReply('现在只能打字唱，语音还没接入。', { user: '唱首歌', history, imageState: state, deliveryConfirmed: true }).ok, true);
  assert.equal(reviewReply('我给你来一张表格', { user: '整理成表格', history: [], imageState: { state: 'none', taskActive: false } }).ok, true);
});

test('stored request proof survives a new user message without an assistant image receipt', () => {
  assert.equal(state.state, 'sent'); assert.equal(state.taskActive, false);
  const next = resolveImageReplyState({ history: [...sentHistory, { role: 'user', content: '棒棒哒', ts: 3000 }] });
  assert.equal(next.state, 'sent'); assert.equal(next.latestReceipt.messageId, 123);
  assert.ok(imageReplyStateContext(next).includes('不代表用户已读'));
});

test('catalog and current-turn receipts are proof; assistant claims and missing IDs are not', () => {
  assert.equal(resolveImageReplyState({ latestDelivery: receipt }).state, 'sent');
  assert.equal(resolveImageReplyState({ receipts: [{ ...receipt, type: 'image' }] }).state, 'sent');
  assert.equal(resolveImageReplyState({ history: [{ role: 'assistant', content: '图片已经发出去了' }] }).state, 'none');
  assert.equal(resolveImageReplyState({ latestDelivery: { messageId: null } }).state, 'none');
  assert.equal(resolveImageReplyState({ history: [{ role: 'user', ts: 1, imageRequest: { state: 'sent' } }] }).state, 'unconfirmed');
});

test('a newer active or failed request stays distinct from the earlier sent image', () => {
  const active = resolveImageReplyState({ history: sentHistory, activeJob: { status: { state: 'generating' } } });
  assert.equal(active.taskActive, true); assert.equal(active.state, 'generating');
  assert.equal(active.latestReceipt.messageId, 123);
  const failed = resolveImageReplyState({ history: [...sentHistory, { role: 'user', ts: 3000, imageRequest: { state: 'failed' } }] });
  assert.equal(failed.state, 'failed'); assert.equal(failed.latestReceipt.messageId, 123);
  const stale = resolveImageReplyState({ history: [{ role: 'user', ts: 3000, imageRequest: { state: 'generating' } }] });
  assert.equal(stale.taskActive, false); assert.equal(stale.state, 'unconfirmed', 'stored old progress is not a live task');
});

test('old-picture content remains answerable while a different request is pending or failed', async () => {
  for (const current of [resolveImageReplyState({ history: sentHistory, activeJob: { status: { state: 'generating' } } }),
    resolveImageReplyState({ history: [...sentHistory, { role: 'user', ts: 3000, imageRequest: { state: 'failed' } }] })]) {
    const context = { user: '你刚发的图片是什么', history: sentHistory, imageState: current };
    const fixed = await finalizeReply('哪张还不知道，得等记录出来', context, async () => { throw Error('Offline'); });
    assert.match(fixed.text, /上一张已发的图是.*托腮微笑/u);
    assert.equal(reviewReply(fixed.text, context).ok, true);
    assert.equal(current.state === 'sent', false, 'describing the old receipt cannot complete the new request');
  }
});

test('actual false denial drafts are rejected, including a failed model rewrite', async () => {
  for (const draft of ['在呐～图还是没回执，我有点小郁闷', '谢谢捧场啊哈哈，不过图我这边还是没能真发出去，只能先欠着']) {
    const context = { user: '棒棒哒', history: sentHistory, imageState: state, deliveryConfirmed: true };
    assert.ok(reviewReply(draft, context).reasons.includes('ignoring-confirmed-image'));
    for (const generate of [async () => { throw Error('offline model unavailable'); }, async () => draft]) {
      const result = await finalizeReply(draft, context, generate);
      assert.equal(result.text, '嘿嘿，喜欢就好～');
      assert.equal(reviewReply(result.text, context).ok, true);
    }
  }
});

test('no-task promises are rejected while legitimate in-progress replies remain allowed', async () => {
  for (const draft of ['好，那我再挑一张～发出去你帮我看看有没有', '成，先等一会儿，我这边有确切回执就喊你']) {
    const context = { user: '有了吗', history: sentHistory, imageState: state, deliveryConfirmed: true };
    assert.ok(reviewReply(draft, context).reasons.includes('image-task-not-running'));
    const result = await finalizeReply(draft, context, async () => { throw Error('offline model unavailable'); });
    assert.equal(result.text, '最近那张已经发出去了，现在没在处理新的图片。');
  }
  const pending = { state: 'generating', taskActive: true, latestReceipt: receipt };
  assert.equal(reviewReply('新图还在处理，尚未确认发出。', { user: '图片进度', imageState: pending }).ok, true);
});

test('repair receives structured facts and rechecks state changes during generation', async () => {
  const prompt = repairRequest('图没发出去', { user: '棒棒哒', imageState: state, replyContext: 'fixture-context' });
  assert.ok(prompt.includes('123')); assert.ok(prompt.includes('fixture-context'));
  let current = { state: 'generating', taskActive: true, latestReceipt: null };
  const result = await finalizeReply('长'.repeat(100), { user: '棒棒哒', getImageState: () => current }, async () => {
    current = state;
    return '图还是没回执';
  });
  assert.equal(result.text, '嘿嘿，喜欢就好～');
});

test('the installed reply review uses the refreshed structured proof instead of success wording', async () => {
  const source = fs.readFileSync(new URL('../../dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('            const reviewed = await finalizeReply(preview, {');
  const end = source.indexOf('            if (reviewed.revised)', start);
  assert.ok(start > 0 && end > start);
  let observed;
  const result = await vm.runInNewContext('(async () => {\n' + source.slice(start, end) + '\nreturn reviewed; })()', {
    endReview: () => {}, finalizeReply, preview: '谢谢捧场啊哈哈，不过图我这边还是没能真发出去，只能先欠着',
    text: '棒棒哒', responseInput: '棒棒哒', hist: sentHistory, imageState: { state: 'none' }, getImageState: () => state, galleryFacts: null,
    qzoneFacts: { publicationConfirmed: false }, replyContext: '本轮从图库挑选的已有图片已确认发送成功', imageCapabilities: null,
    timing: { reviewResult: value => { observed = value; } },
    repair: async request => { assert.ok(request.includes('123')); throw Error('offline unavailable'); },
  });
  assert.equal(result.text, '嘿嘿，喜欢就好～');
  assert.ok(result.reasons.includes('ignoring-confirmed-image'));
  assert.equal(observed.finalChars, [...result.text].length); assert.equal(observed.revised, true);
});
