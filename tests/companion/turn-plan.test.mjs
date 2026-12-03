import test from 'node:test';
import assert from 'node:assert/strict';
import { createTurnPlan, currentActionInput } from '../../companion/app/turn-plan.mjs';
import { createTurnBudget } from '../../companion/app/turn-budget.mjs';
import { createQqMessageHistory } from '../../companion/app/qq-message-history.mjs';
import { createChatStorage } from '../../companion/app/chat-storage.mjs';
import { createQqTurns } from '../../companion/app/qq-turns.mjs';

const identity = { accountId: 'bot-a', conversationKey: 'qq:111111', userId: '111111', messageId: 123 };
const plan = (text, extra = {}) => createTurnPlan({ text, identity, revision: 1, ...extra });
globalThis.fetch = () => { throw Error('Network forbidden'); };

test('one plan retains the image and voice combination with allowlisted distinct actions', async () => {
  const result = await plan('发一张图库照片，再用语音说一句');
  assert.equal(result.image, 'gallery'); assert.equal(result.voice, true);
  assert.deepEqual(result.actions, ['gallery', 'voice-reply']);
  const draw = await plan('画一张图，并发条语音');
  assert.equal(draw.image, 'generate-image'); assert.equal(draw.voice, true);
});

test('later correction replaces an earlier drawing request without dropping the gallery action', async () => {
  const result = await plan('帮我画张图\n不用生成图片，发图库里面的');
  assert.equal(result.image, 'gallery'); assert.equal(result.media.generate, false);
  assert.equal((await plan('发张照片\n不用发图片了')).image, 'none');
  assert.equal((await plan('画张图\n算了')).image, 'none');
  assert.equal((await plan('画张图\n别生成了')).image, 'none');
  assert.equal((await plan('画张图\n改聊别的')).image, 'none');
});

test('quotes, code, reported speech and technical questions cannot become live media requests', async () => {
  for (const text of ['他说“发一张图片，用语音回复我”', '他说发一张图片', '```发张照片```', '> 发张图片', '怎么生成图片', '语音功能怎么设置']) {
    const result = await plan(text);
    assert.equal(result.image, 'none', text); assert.equal(result.voice, false, text);
  }
  assert.equal((await plan('他说“不要发图”，但你现在给我发张照片')).image, 'gallery');
  assert(!currentActionInput('“画张图”\n给我看看图库').imageText.includes('画张图'));
});

test('existing picture questions, quotations and image-only input bypass semantic classification', async () => {
  const resolve = () => { throw Error('Should not classify'); };
  assert.equal((await plan('为什么这么说', { quoteQuestion: true, resolve })).image, 'none');
  assert.equal((await plan('[图片]', { hasImages: true, resolve })).image, 'none');
  assert.equal((await plan('画好了吗', { progressQuestion: true, activeImage: true, resolve })).activeImage, 'keep');
  const result = await plan('这张图片是什么', { history: [{ role: 'user', content: '发张照片', ts: Date.now() }] });
  assert.equal(result.image, 'none');
});

test('keep/query does not launch another image; an explicit replacement cancels the old task', async () => {
  const result = await plan('好', { activeImage: true, keepActiveHint: true });
  assert.equal(result.activeImage, 'keep'); assert.equal(result.image, 'none');
  const query = await plan('进度怎么样', { activeImage: true, progressQuestion: true });
  assert.equal(query.queryImage, true); assert.deepEqual(query.actions, ['query-task']);
  const cancel = await plan('别画了', { activeImage: true });
  assert.equal(cancel.activeImage, 'cancel'); assert.equal(cancel.image, 'none');
  const replace = await plan('重新画一张图', { activeImage: true });
  assert.equal(replace.image, 'generate-image'); assert.equal(replace.activeImage, 'cancel');
});

test('negative voice choice is preserved separately from an allowed image', async () => {
  const result = await plan('发张照片，不要用语音回复');
  assert.equal(result.image, 'gallery'); assert.equal(result.voice, false);
  const correction = await plan('发条语音\n还是文字吧');
  assert.equal(correction.voice, false);
});

test('picture progress is scoped to sanitized input and a recent current topic', async () => {
  const now = Date.now();
  const photo = [{ role: 'user', content: '发张图片', ts: now - 2000 }];
  const resolve = () => ({ photo: false });
  for (const text of ['最近怎么样了', '工作进度怎么样了', '他说“画好了没”是什么意思', '你说‘画好了没’这句什么意思', '你说的画好了没是什么意思', '```画好了吗```', '图片功能怎么生成图片']) {
    const result = await plan(text, { history: photo, resolve, now });
    assert.equal(result.queryImage, false, text); assert.equal(result.image, 'none', text);
  }
  for (const text of ['画好了没', '生成好了吗', '刚才那张图怎么样了', '刚才那张好了没', '好了没', '进度怎么样', '能看到进度吗']) {
    const result = await plan(text, { history: photo, now, resolve: () => { throw Error('No intent model for a query'); } });
    assert.equal(result.queryImage, true, text); assert.equal(result.image, 'none', text);
  }
  for (const history of [[], photo.map(m => ({ ...m, ts: now - 6 * 60000 })),
    [...photo, { role: 'user', content: '聊点别的', ts: now - 1000 }],
    [...photo, { role: 'assistant', content: '晚饭吃面条吧', ts: now - 1000 }]]) {
    assert.equal((await plan('好了没', { history, resolve, now })).queryImage, false);
  }
  assert.equal((await plan('好了没', { activeImage: true, resolve, now })).queryImage, true);
  assert.equal((await plan('刚才那张图怎么样了', { resolve, now })).queryImage, true);
});

test('progress plus a new request preserves the action, while cancellation wins over a query', async () => {
  const history = [{ role: 'user', content: '发张图片', ts: Date.now() - 2000 }];
  const draw = await plan('画好了没，另外再画一张猫', { history, activeImage: true });
  assert.equal(draw.image, 'generate-image'); assert.equal(draw.queryImage, false);
  assert.equal(draw.activeImage, 'cancel'); assert.doesNotMatch(draw.imageRequest, /好了没/);
  const gallery = await plan('刚才那张图怎么样了，另外发一张图库照片', { history, activeImage: true });
  assert.equal(gallery.image, 'gallery'); assert.equal(gallery.activeImage, 'cancel');
  for (const text of ['画好了没，先别画', '取消，画好了没', '先别画', '取消，别发了']) {
    const cancel = await plan(text, { history, activeImage: true });
    assert.equal(cancel.image, 'none', text); assert.equal(cancel.queryImage, false, text);
    assert.equal(cancel.activeImage, 'cancel', text);
  }
});

test('another picture differs from waiting or confirming the current job', async () => {
  const history = [{ role: 'user', content: '发张图片', ts: Date.now() - 2000 }];
  const next = await plan('再来一张', { history, activeImage: true, keepActiveHint: true });
  assert.equal(next.image, 'gallery'); assert.equal(next.activeImage, 'cancel');
  for (const text of ['好', '我看看', '发吧']) {
    const wait = await plan(text, { history, activeImage: true, keepActiveHint: true });
    assert.equal(wait.image, 'none', text); assert.equal(wait.activeImage, 'keep', text);
    assert.equal(wait.queryImage, false, text);
  }
});

test('capability denial cannot silently turn a drawing into a different image action', async () => {
  const denied = await plan('画张图，发条语音', { permissions: { gallery: true, generate: false, voice: false } });
  assert.equal(denied.image, 'none'); assert.equal(denied.voice, false);
  assert.deepEqual(denied.denied, ['generate-image', 'voice-reply']);
  assert.equal((await plan('发张照片', { permissions: {} })).image, 'none');
});

test('group messages cannot execute private media or voice even with otherwise broad permissions', async () => {
  const result = await plan('画张图，发条语音，发个空间', { privateChat: false });
  assert.equal(result.image, 'none'); assert.equal(result.voice, false); assert.equal(result.publication, 'none');
});

test('public invitations remain a separate owner-only scheduler decision', async () => {
  assert.equal((await plan('发个空间')).publication, 'denied');
  const result = await plan('发个空间', { permissions: { publish: true } });
  assert.equal(result.publication, 'invite'); assert.equal(result.image, 'none');
});

test('only one intent resolver call consumes the shared budget and timeout creates no action', async () => {
  let calls = 0;
  const result = await plan('想欣赏另一种感觉', { resolve: async () => { calls++; return { photo: true, unknown: 'discard' }; } });
  assert.equal(calls, 1); assert.equal(result.image, 'gallery'); assert.equal(result.media.unknown, undefined);
  const expired = await plan('看看照片', { budget: createTurnBudget({ limitMs: 20 }), resolve: () => new Promise(() => {}) });
  assert.equal(expired.image, 'none'); assert.equal(expired.media.uncertain, true);
});

test('plan identities are stable across replay and separate users, accounts, events and groups', async () => {
  const a = await plan('发张照片'), replay = await plan('发张照片', { revision: 99 });
  assert.equal(a.id, replay.id);
  for (const change of [{ accountId: 'bot-b' }, { conversationKey: 'qq:group:bot-a:999999' }, { userId: '222222' }, { messageId: 124 }]) {
    assert.notEqual((await plan('发张照片', { identity: { ...identity, ...change } })).id, a.id);
  }
  assert(!JSON.stringify(a).includes('111111')); assert(Object.isFrozen(a));
  await assert.rejects(plan('x', { identity: {} }), TypeError);
});

test('execution claims are persisted once, allow at most one image and one voice, and survive reload', async () => {
  let snapshot;
  const histories = new Map();
  const history = createQqMessageHistory({ histories, persist: () => { snapshot = structuredClone(histories); }, trimHistory: x => x });
  const handle = history.receive(identity.conversationKey, { text: '发张照片，发条语音', messageId: 123 }, 'bot-a');
  const decision = await plan(handle.message.content);
  assert.equal(await history.setPlan(handle, decision), true);
  const results = await Promise.all([history.claimAction(handle, decision, 'gallery'), history.claimAction(handle, decision, 'gallery')]);
  assert.deepEqual(results, [true, false]);
  assert.equal(await history.claimAction(handle, decision, 'voice-reply'), true);
  assert.equal(await history.claimAction(handle, decision, 'generate-image'), false);
  const restored = createQqMessageHistory({ histories: snapshot, persist() {}, trimHistory: x => x });
  assert.equal(restored.hasReceived(identity.conversationKey, { messageId: 123 }, 'bot-a'), true);
  assert.equal(restored.hasReceived(identity.conversationKey, { messageId: 123 }, 'bot-b'), false);
  const restoredHandle = { key: identity.conversationKey, message: snapshot.get(identity.conversationKey)[0] };
  assert.equal(await restored.claimAction(restoredHandle, decision, 'gallery'), false);
});

test('a failed durable primary save prevents action admission with the actual storage implementation', async () => {
  const histories = new Map(); let fail = false;
  const storage = createChatStorage({ histories, getDomain: () => ({ table: () => ({ put: async () => { if (fail) throw Object.assign(Error(), { code: 'EIO' }); } }) }),
    mirrorEnabled: () => false, log() {} });
  const history = createQqMessageHistory({ histories, persist: key => storage.persist(key), trimHistory: x => x });
  const handle = history.receive('qq:111111', { text: '发张照片', messageId: 123 }, 'bot-a');
  const decision = await plan('发张照片');
  await history.setPlan(handle, decision); fail = true;
  await assert.rejects(history.claimAction(handle, decision, 'gallery'), { code: 'action-save-failed' });
  assert.equal(await history.claimAction(handle, decision, 'gallery'), false, 'an uncertain save must not automatically retry the action');
});

test('the latest queued plan remains coupled to its executor after merging pending jobs', async () => {
  const turns = createQqTurns();
  const first = await plan('发条语音'), latest = await plan('还是文字吧', { identity: { ...identity, messageId: 124 }, revision: 2 });
  turns.enqueue('qq:111111', { text: '发条语音', incomingRevision: 1, plannedTurn: { plan: first } });
  turns.enqueue('qq:111111', { text: '还是文字吧', incomingRevision: 2, plannedTurn: { plan: latest } });
  assert.equal(turns.take('qq:111111').plannedTurn.plan.voice, false);
});
