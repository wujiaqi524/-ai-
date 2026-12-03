import test from 'node:test';
import assert from 'node:assert/strict';
import { createTurnPlan, turnPlanContext } from '../../companion/app/turn-plan.mjs';
import { createQqMessageHistory, imageRequestHistoryContext } from '../../companion/app/qq-message-history.mjs';
import { tasksForHistory } from '../../companion/app/task-store.mjs';
import { finalizeReply, reviewReply } from '../../companion/app/reply-review.mjs';

globalThis.fetch = () => { throw Error('Live network forbidden'); };
const now = Date.now();
const identity = { accountId: 'bot-a', conversationKey: 'qq:111111', userId: '111111', messageId: 2 };
const source = (kind = 'generate-image', state = 'generating', extra = {}) => ({ role: 'user', content: '画一张穿红裙子的蓝发角色',
  ts: now - 1000, qqAccountId: 'bot-a', turnPlan: { id: 'a'.repeat(32), image: kind, imageRequestText: '画一张穿红裙子的蓝发角色',
    imageSpec: { base: '画一张穿红裙子的蓝发角色', changes: [] }, actions: [kind], claims: {}, createdAt: now - 1000 },
  imageRequest: { state, jobId: '11111111-1111-4111-8111-111111111111' }, ...extra });
const plan = (text, options = {}) => createTurnPlan({ text, identity, revision: 2, now,
  resolve: () => ({ photo: false }), ...options });

test('an active drawing adjustment preserves the original request and calls no semantic model', async () => {
  for (const text of ['改成蓝色', '换套衣服', '背景换成海边', '衣服要白色', '重新画一张']) {
    const result = await plan(text, { history: [source()], activeImage: true });
    assert.equal(result.image, 'generate-image', text); assert.equal(result.activeImage, 'cancel');
    assert.equal(result.imageAdjustment.status, 'recreate'); assert.match(result.imageRequest, /蓝发角色/);
    assert.ok(result.imageRequest.includes(text)); assert.equal(result.imageAdjustment.sourcePlanId, 'a'.repeat(32));
  }
});

test('gallery adjustments keep their original route, while denied generation leaves the old task alone', async () => {
  const gallery = await plan('换套衣服', { history: [source('gallery')], activeImage: true });
  assert.equal(gallery.image, 'gallery'); assert.equal(gallery.media.generate, false);
  const denied = await plan('改成蓝色', { history: [source()], activeImage: true, permissions: { gallery: true, generate: false } });
  assert.equal(denied.image, 'none'); assert.equal(denied.activeImage, 'keep');
});

test('unsubmitted drawing and adjustments merge once with no old task relation', async () => {
  const result = await plan('画一张穿红裙子的蓝发角色\n改成蓝色\n背景换成海边');
  assert.equal(result.image, 'generate-image'); assert.equal(result.imageAdjustment.status, 'merged');
  assert.equal(result.imageAdjustment.sourcePlanId, undefined); assert.equal(result.imageSpec.changes.length, 2);
});

test('delivery, unknown outcomes and saved old running states block implicit recreation', async () => {
  for (const [state, activeImage] of [['delivering', true], ['unconfirmed', false], ['generating', false]]) {
    const result = await plan('改成蓝色', { history: [source('generate-image', state)], activeImage });
    assert.equal(result.image, 'none', state); assert.equal(result.imageAdjustment.status, 'awaiting-original');
    assert.match(turnPlanContext(result), /调整尚未应用/);
    if (activeImage) assert.equal(result.activeImage, 'keep');
  }
  assert.equal((await plan('改成蓝色', { history: [source('generate-image', 'sent')] })).image, 'generate-image');
});

test('missing parameters or excessive adjustments request a final specification without losing constraints', async () => {
  const missing = source(); delete missing.turnPlan.imageSpec; delete missing.turnPlan.imageRequestText;
  assert.equal((await plan('换套衣服', { history: [missing], activeImage: true })).imageAdjustment.status, 'missing-request');
  const full = source(); full.turnPlan.imageSpec.changes = ['背景换成海边', '头发改成粉色', '衣服换成白色', '加个帽子'];
  const result = await plan('改成蓝色', { history: [full], activeImage: true });
  assert.equal(result.image, 'none'); assert.equal(result.activeImage, 'keep'); assert.equal(result.imageAdjustment.status, 'request-limit');
});

test('quotes, self actions, ended topics, expired sources and foreign accounts cannot authorize an edit', async () => {
  for (const [text, history] of [
    ['他说“改成蓝色”', [source()]], ['我要换套衣服出门', [source()]], ['换套衣服是什么意思', [source()]],
    ['衣服很好看', [source()]], ['背景换成海边会好看吗', [source()]],
    ['改成蓝色', [source(), { role: 'user', content: '聊点别的', ts: now - 100 }]],
    ['改成蓝色', [source('generate-image', 'sent', { ts: now - 6 * 60000 })]],
    ['改成蓝色', [source('generate-image', 'sent', { qqAccountId: 'bot-b' })]],
    ['改成蓝色', []],
  ]) assert.equal((await plan(text, { history })).imageAdjustment, null, text);
});

test('replacement links and original requests survive reconstruction without replay or terminal regression', async () => {
  let saved;
  const histories = new Map([['qq:111111', [source('generate-image', 'sent')]]]);
  const store = createQqMessageHistory({ histories, persist: () => { saved = structuredClone(histories); }, trimHistory: x => x });
  const previous = { key: identity.conversationKey, message: histories.get(identity.conversationKey)[0] };
  const next = store.receive(identity.conversationKey, { text: '改成蓝色', messageId: 2 }, 'bot-a');
  const decision = await plan('改成蓝色', { history: [previous.message] });
  await store.setPlan(next, decision); await store.linkImageReplacement(previous, next, decision);
  store.updateImage(next, { state: 'accepted', jobId: '22222222-2222-4222-8222-222222222222' });
  store.updateImage(next, { state: 'failed' });
  const restored = saved.get(identity.conversationKey);
  assert.match(restored[1].turnPlan.imageRequestText, /蓝发角色/);
  assert.equal(restored[0].imageRequest.replacedByPlanId, decision.id);
  assert.equal(restored[1].imageRequest.replacesPlanId, previous.message.turnPlan.id);
  assert.equal(restored[0].imageRequest.state, 'sent');
  assert.equal(tasksForHistory(restored, identity.conversationKey, { runtimeId: 'new-runtime', accountId: 'bot-a' }).at(-1).replacesPlanId, previous.message.turnPlan.id);
  assert.match(imageRequestHistoryContext(restored), /replacedByPlanId/);
  assert.equal((await plan('背景换成海边', { history: restored })).imageSpec.changes.length, 2);
});

test('replacement identity and failed durable saves stop cancellation admission', async () => {
  let fail = false;
  const histories = new Map([['qq:111111', [source()]]]);
  const store = createQqMessageHistory({ histories, persist: async () => { if (fail) throw Error('Synthetic save failure'); }, trimHistory: x => x });
  const previous = { key: identity.conversationKey, message: histories.get(identity.conversationKey)[0] };
  const next = store.receive(identity.conversationKey, { text: '改成蓝色', messageId: 2 }, 'bot-a');
  const decision = await plan('改成蓝色', { history: [previous.message], activeImage: true });
  await store.setPlan(next, decision);
  assert.equal(await store.linkImageReplacement({ ...previous, key: 'qq:222222' }, next, decision), false);
  assert.equal(await store.linkImageReplacement({ ...previous, message: { ...previous.message, qqAccountId: 'bot-b' } }, next, decision), false);
  fail = true;
  await assert.rejects(store.linkImageReplacement(previous, next, decision), /Synthetic save failure/);
  await assert.rejects(store.requestCancellation(previous), /Synthetic save failure/);
});

test('a failed or blocked adjustment cannot be described as applied, even when rewriting fails', async () => {
  for (const [replyContext, imageState] of [
    ['本次调整尚未应用，没有因此提交第二张。', { state: 'sent', taskActive: false }],
    ['本次调整用原始要求加最新修改重新绘图。', { state: 'failed', taskActive: false }],
  ]) {
    const context = { user: '改成蓝色', history: [], replyContext, imageState };
    assert.equal(reviewReply('已经帮你改好啦', context).ok, false);
    for (const rewrite of [async () => { throw Error('Offline'); }, async () => '已经改成蓝色了']) {
      const fixed = await finalizeReply('已经帮你改好啦', context, rewrite);
      assert.match(fixed.text, /没应用|没做成功/); assert.equal(reviewReply(fixed.text, context).ok, true, JSON.stringify({ fixed, review: reviewReply(fixed.text, context) }));
    }
  }
});

test('requested cancellation is not reported as completed, and late delivery cannot be called retracted', async () => {
  for (const state of ['generating', 'unconfirmed', 'sent']) {
    const record = source('generate-image', state); record.imageRequest.cancelRequestedAt = now;
    const context = { user: '别画了', history: [record], replyContext: '旧图片任务已请求停止，取消是否完成依据最终状态。',
      imageState: { state, taskActive: state === 'generating' } };
    const fixed = await finalizeReply('已经取消啦', context, async () => { throw Error('Offline'); });
    assert.match(fixed.text, state === 'sent' ? /不能靠取消撤回/ : /还没确认/);
    assert.equal(reviewReply(fixed.text, context).ok, true);
  }
});
