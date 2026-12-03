import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { createQqMessageHistory } from '../../companion/app/qq-message-history.mjs';
import { createChatStorage } from '../../companion/app/chat-storage.mjs';
import { tasksForHistory, taskRecoveryContext, canAdvanceTask } from '../../companion/app/task-store.mjs';
import { createSelfieHandler } from '../../companion/app/selfie.mjs';
import { getImageJobStatus } from '../../companion/app/image-client.mjs';
import { deliverManualVoiceReply } from '../../companion/app/reply-voice.mjs';
import { createChatScheduler } from '../../companion/app/chat-scheduler.mjs';
import { createQqTurns } from '../../companion/app/qq-turns.mjs';
import { createTurnTiming } from '../../companion/app/turn-budget.mjs';
import { deliverReplyBubbles } from '../../companion/app/reply-bubbles.mjs';

globalThis.fetch = () => { throw Error('Live network forbidden'); };
const key = 'qq:111111';
const plan = { id: 'a'.repeat(32), version: 'turn-plan-20261130a', revision: 1, image: 'gallery', voice: true,
  activeImage: 'none', queryImage: false, publication: 'none', denied: [], actions: ['gallery', 'voice-reply'] };
function fixture() {
  const histories = new Map(); let snapshot, fail = false;
  const storage = createChatStorage({ histories, getDomain: () => ({ table: () => ({ put: async (_key, data) => {
    if (fail) throw Object.assign(Error('synthetic disk full'), { code: 'ENOSPC' }); snapshot = structuredClone(data);
  } }) }), mirrorEnabled: () => false, log() {} });
  const history = createQqMessageHistory({ histories, persist: () => storage.persist(), trimHistory: x => x });
  const handle = history.receive(key, { text: '合成请求', messageId: 1 }, 'bot-a');
  return { histories, history, handle, storage, failWrites() { fail = true; },
    async prepare() { await history.setPlan(handle, plan, { turnId: randomUUID() }); },
    reopen() {
      const restored = new Map(Object.entries(structuredClone(snapshot)).filter(([, value]) => Array.isArray(value)));
      const fresh = createQqMessageHistory({ histories: restored, persist() {}, trimHistory: x => x });
      return { history: fresh, histories: restored, handle: { key, message: restored.get(key)[0] } };
    } };
}

test('saved planned actions become interrupted after reconstruction and are never automatically replayed', async () => {
  const f = fixture(); await f.prepare();
  const old = f.reopen(), before = structuredClone(old.histories);
  const tasks = tasksForHistory(old.histories.get(key), key, { runtimeId: old.history.runtimeId });
  assert.equal(tasks.length, 2); assert.ok(tasks.every(t => t.state === 'interrupted'));
  assert.equal(old.history.hasReceived(key, { messageId: 1 }, 'bot-a'), true);
  assert.deepEqual(old.histories, before); assert.equal(old.history.taskStatus().autoReplay, false);
});

test('running and delivering actions without proof reconstruct as unknown while retaining their original stage', async () => {
  for (const stage of ['running', 'delivering']) {
    const f = fixture(); await f.prepare(); await f.history.claimAction(f.handle, plan, 'voice-reply');
    await f.history.stageAction(f.handle, plan, 'voice-reply', stage);
    const fresh = f.reopen();
    const task = tasksForHistory(fresh.histories.get(key), key, { runtimeId: fresh.history.runtimeId }).find(t => t.kind === 'voice-reply');
    assert.equal(task.state, 'unconfirmed'); assert.equal(task.stage, stage);
    assert.equal(await fresh.history.claimAction(fresh.handle, plan, 'voice-reply'), false);
  }
});

test('reply finalization closes running failure and unstarted superseded work without touching the image worker', async () => {
  const f = fixture(); await f.prepare();
  await f.history.claimAction(f.handle, plan, 'voice-reply');
  await f.history.stageAction(f.handle, plan, 'voice-reply', 'running');
  await f.history.claimAction(f.handle, plan, 'gallery');
  await f.history.stageAction(f.handle, plan, 'gallery', 'running');
  await f.history.settleReplyActions(f.handle, plan, 'failed');
  assert.equal(f.handle.message.turnPlan.claims['voice-reply'].state, 'failed');
  assert.equal(f.handle.message.turnPlan.claims.gallery.state, 'running');
  const other = fixture(); await other.prepare();
  await other.history.settleReplyActions(other.handle, plan, 'superseded');
  assert.equal(other.handle.message.turnPlan.claims['voice-reply'].state, 'superseded');
});

test('exception after delivery starts ends as unknown and cannot be claimed or replayed', async () => {
  const f = fixture(); await f.prepare();
  await f.history.claimAction(f.handle, plan, 'voice-reply');
  await f.history.stageAction(f.handle, plan, 'voice-reply', 'delivering');
  await f.history.settleReplyActions(f.handle, plan, 'failed');
  assert.equal(f.handle.message.turnPlan.claims['voice-reply'].state, 'unconfirmed');
  assert.equal(await f.history.claimAction(f.handle, plan, 'voice-reply'), false);
  assert.equal(tasksForHistory(f.histories.get(key), key, { runtimeId: f.history.runtimeId })
    .find(task => task.kind === 'voice-reply').reason, 'delivery-not-confirmed');
});

test('finalization preserves sent receipts, is idempotent and exposes persistence failure', async () => {
  const f = fixture(); await f.prepare(); await f.history.claimAction(f.handle, plan, 'voice-reply');
  await f.history.finishAction(f.handle, plan, 'voice-reply', 'sent', { messageId: 123 });
  await f.history.settleReplyActions(f.handle, plan, 'failed');
  await f.history.settleReplyActions(f.handle, plan, 'superseded');
  assert.equal(f.handle.message.turnPlan.claims['voice-reply'].state, 'sent');
  assert.equal(f.handle.message.turnPlan.claims['voice-reply'].receipt.messageId, 123);
  const other = fixture(); await other.prepare(); other.failWrites();
  await assert.rejects(other.history.settleReplyActions(other.handle, plan, 'failed'), { code: 'action-save-failed' });
  assert.equal(other.storage.status().primary.state, 'failed');
});

test('successful voice proof persists before assistant commit and survives restart without downgrade', async () => {
  const f = fixture(); await f.prepare(); await f.history.claimAction(f.handle, plan, 'voice-reply');
  await f.history.finishAction(f.handle, plan, 'voice-reply', 'sent', { messageId: 101, type: 'voice', jobId: randomUUID() });
  await f.history.finishAction(f.handle, plan, 'voice-reply', 'cancelled');
  assert.equal(await f.history.stageAction(f.handle, plan, 'voice-reply', 'running'), false);
  const fresh = f.reopen();
  const task = tasksForHistory(fresh.histories.get(key), key, { runtimeId: fresh.history.runtimeId }).find(t => t.kind === 'voice-reply');
  assert.equal(task.state, 'sent'); assert.equal(task.receipt.messageId, 101); assert.equal(fresh.histories.get(key).length, 1);
});

test('sent without a real receipt is unknown and late progress cannot overwrite a terminal result', async () => {
  const f = fixture(); await f.prepare(); await f.history.claimAction(f.handle, plan, 'voice-reply');
  await f.history.finishAction(f.handle, plan, 'voice-reply', 'sent');
  assert.equal(f.handle.message.turnPlan.claims['voice-reply'].state, 'unconfirmed');
  assert.equal(await f.history.stageAction(f.handle, plan, 'voice-reply', 'running'), false);
  f.history.updateImage(f.handle, { state: 'failed' }); f.history.updateImage(f.handle, { state: 'generating' });
  assert.equal(f.handle.message.imageRequest.state, 'failed');
  f.history.updateImage(f.handle, { state: 'sent', messageId: 202 });
  f.history.updateImage(f.handle, { state: 'cancelled' });
  assert.equal(f.handle.message.imageRequest.state, 'sent'); assert.equal(f.handle.message.imageRequest.receipt.messageId, 202);
});

test('save failure at the sending boundary blocks side effects and remains visible to runtime storage diagnostics', async () => {
  const f = fixture(); await f.prepare(); await f.history.claimAction(f.handle, plan, 'voice-reply'); f.failWrites(); let sent = 0;
  await assert.rejects(async () => {
    await f.history.stageAction(f.handle, plan, 'voice-reply', 'delivering'); sent++;
  }, { code: 'action-save-failed' });
  assert.equal(sent, 0); assert.equal(f.storage.status().primary.state, 'failed');
  assert.equal(f.storage.status().primary.error.code, 'ENOSPC');
});

test('crash after a hypothetical successful send but before result persistence stays unknown and cannot claim again', async () => {
  const f = fixture(); await f.prepare(); await f.history.claimAction(f.handle, plan, 'voice-reply');
  await f.history.stageAction(f.handle, plan, 'voice-reply', 'delivering');
  // Platform success occurred outside durable state; reconstruct the last snapshot.
  const fresh = f.reopen();
  assert.equal(tasksForHistory(fresh.histories.get(key), key, { runtimeId: fresh.history.runtimeId }).find(t => t.kind === 'voice-reply').state, 'unconfirmed');
  assert.equal(await fresh.history.claimAction(fresh.handle, plan, 'voice-reply'), false);
});

test('legacy claims remain readable, private account filtering applies and routine chat does not report old tasks', () => {
  const rows = [{ role: 'user', content: 'PRIVATE_REQUEST', ts: 1, qqAccountId: 'bot-a', turnPlan: { ...plan, claims: { 'voice-reply': { state: 'claimed' } } } }];
  assert.equal(tasksForHistory(rows, key, { runtimeId: 'new' }).find(t => t.kind === 'voice-reply').state, 'unconfirmed');
  assert.deepEqual(tasksForHistory(rows, key, { accountId: 'bot-b' }), []);
  assert.equal(taskRecoveryContext(rows, key, { query: '今天怎么样' }), '');
  const context = taskRecoveryContext(rows, key, { query: '刚才语音发了吗', runtimeId: 'new', accountId: 'bot-a' });
  assert.match(context, /unconfirmed/u); assert.doesNotMatch(context, /PRIVATE_REQUEST|111111/u);
});

test('publication invitation accepted remains an invitation, never a fabricated published receipt', async () => {
  const f = fixture(), invitation = { ...plan, publication: 'invite', actions: [] };
  await f.history.setPlan(f.handle, invitation); await f.history.claimAction(f.handle, invitation, 'publication-invite');
  await f.history.finishAction(f.handle, invitation, 'publication-invite', 'accepted');
  const fresh = f.reopen(), task = tasksForHistory(fresh.histories.get(key), key, { runtimeId: fresh.history.runtimeId })[0];
  assert.equal(task.state, 'accepted'); assert.equal(task.receipt, null);
});

function progressHandler(stored) {
  let generations = 0;
  const handler = createSelfieHandler({ loadUsers: () => ({ owner: '111111', roles: { '222222': 'user' } }),
    deliveryForJob: (uid, jobId) => uid === '111111' && jobId === stored?.jobId ? stored : null,
    log() {}, listImages: () => [], generateImage: () => { generations++; throw Error('Must not execute'); },
    generationProgress: () => null });
  return { get generations() { return generations; }, call: url => new Promise(resolve => {
    handler({ method: 'GET', url }, { writeHead(status) { this.status = status; }, end(body) { resolve({ status: this.status, body: JSON.parse(body) }); } });
  }) };
}
test('new image service instance restores proof through read-only original-job progress without sending', async () => {
  const jobId = randomUUID(), h = progressHandler({ jobId, accountId: 'bot-a', messageId: 303, description: 'synthetic image', ts: 100 });
  const result = await h.call('/progress?id=' + jobId + '&to=111111&account=bot-a');
  assert.equal(result.status, 200); assert.equal(result.body.progress.state, 'sent');
  assert.equal(result.body.progress.receipt.messageId, 303); assert.equal(h.generations, 0);
  assert.equal((await h.call('/progress?id=' + jobId + '&to=111111&account=bot-b')).body.progress, null);
  assert.equal((await h.call('/progress?id=' + jobId + '&to=222222&account=bot-a')).body.progress, null);
});

test('missing or invalid stored image receipts cannot become successful progress', async () => {
  for (const messageId of [null, 0, '', 'not-an-id']) {
    const jobId = randomUUID(), h = progressHandler({ jobId, messageId, accountId: 'bot-a' });
    assert.equal((await h.call('/progress?id=' + jobId + '&to=111111&account=bot-a')).body.progress, null);
    assert.equal(h.generations, 0);
  }
});

test('image status query passes the bound bot account to the existing read-only endpoint', async () => {
  const id = randomUUID(); const status = await getImageJobStatus(id, '111111', { accountId: 'bot-a', fetchFn: async input => {
    const url = new URL(input); assert.equal(url.pathname, '/progress'); assert.equal(url.searchParams.get('account'), 'bot-a');
    return { ok: true, json: async () => ({ progress: { jobId: id, state: 'unconfirmed' } }) };
  } }); assert.equal(status.jobId, id);
});

test('voice send awaits persistence and fails closed when sending state cannot be saved', async () => {
  const identity = { id: 'fixture', sha256: 'synthetic' }, profile = { schemaVersion: 1, mode: 'single', switchingEnabled: false,
    voice: identity, reviews: { speech: { status: 'approved' } } };
  let sends = 0;
  const result = await deliverManualVoiceReply({ histKey: key, requested: true, replyText: '我在。',
    verifySpeech: async () => ({ state: 'matched' }),
    getSettings: () => ({ enabled: true, maxChars: 120, delivery: 'chat', timeoutMs: 1000 }), getProfile: () => profile,
    synthesize: async () => ({ savedVoice: identity }), encode: async () => ({}),
    onSending: async () => { await Promise.resolve(); throw Object.assign(Error('fake disk error'), { code: 'action-save-failed' }); },
    sendVoice: async () => { sends++; } });
  assert.equal(result.state, 'not-sent'); assert.equal(result.reason, 'action-save-failed'); assert.equal(sends, 0);
});

test('actual text platform persists delivering before transport and stores confirmed proof for reconstruction', async () => {
  const f = fixture(); await f.prepare(); const turns = createQqTurns(); turns.receive(key);
  const scheduler = createChatScheduler(); let sends = 0;
  const plannedTurn = { plan, claim: action => f.history.claimAction(f.handle, plan, action),
    stage: (action, state) => f.history.stageAction(f.handle, plan, action, state),
    settle: outcome => f.history.settleReplyActions(f.handle, plan, outcome),
    finish: (action, state, detail) => f.history.finishAction(f.handle, plan, action, state, detail) };
  const source = fs.readFileSync(new URL('../../companion/patches/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('    function platformReplyTurn('), end = source.indexOf('    function ', start + 10);
  const context = vm.createContext({ createTurnTiming, plannedTurn, qqTurns: turns, chatScheduler: scheduler,
    chatAgents: [{ id: 'fixture' }], chatBusy: new Set(), console: { log() {} }, Promise, Date, Math,
    setTimeout: fn => { fn(); return 0; }, firstReplyPause: () => 0, qqReplyBubbles: value => [value], naturalizeQqPunctuation: value => value,
    deliverReplyBubbles, runChatTurn: async () => ({ reply: '合成回复', stickers: [], commitReply() {} }),
    send: async () => { assert.equal(f.handle.message.turnPlan.claims['text-reply'].state, 'delivering'); sends++; return { ok: true, messageId: 404 }; } });
  vm.runInContext(source.slice(start, end) + '\nplatformReplyTurn("qq","fixture","fixture","qq:111111",send,null,"","111111",null,1,[],null,null,null,plannedTurn);', context);
  await scheduler.idle(); assert.equal(sends, 1);
  assert.equal(f.handle.message.turnPlan.claims['voice-reply'].state, 'skipped');
  const fresh = f.reopen(), task = tasksForHistory(fresh.histories.get(key), key, { runtimeId: fresh.history.runtimeId }).find(t => t.kind === 'text-reply');
  assert.equal(task.state, 'sent'); assert.equal(task.receipt.messageId, 404);
});

test('terminal transition policy accepts stronger receipts but rejects stale running or cancellation after sent', () => {
  assert.equal(canAdvanceTask('sent', 'cancelled'), false); assert.equal(canAdvanceTask('failed', 'generating'), false);
  assert.equal(canAdvanceTask('cancelled', 'sent'), true); assert.equal(canAdvanceTask('delivering', 'running'), false);
  assert.equal(canAdvanceTask('delivering', 'accepted'), false);
  const rows = [{ role: 'user', qqAccountId: 'bot-a', imageRequest: { state: 'accepted' },
    turnPlan: { ...plan, claims: { gallery: { state: 'failed' } } } }];
  assert.equal(tasksForHistory(rows, key, { runtimeId: 'new' }).find(task => task.kind === 'gallery').state, 'failed');
});

test('partial text proof preserves confirmed delivery without pretending the remaining bubbles succeeded', async () => {
  const f = fixture(); await f.prepare(); await f.history.claimAction(f.handle, plan, 'text-reply');
  await f.history.stageAction(f.handle, plan, 'text-reply', 'delivering');
  await f.history.finishAction(f.handle, plan, 'text-reply', 'unconfirmed', { receipt: { messageId: 505, type: 'text' } });
  const fresh = f.reopen(), task = tasksForHistory(fresh.histories.get(key), key, { runtimeId: fresh.history.runtimeId }).find(t => t.kind === 'text-reply');
  assert.equal(task.state, 'unconfirmed'); assert.equal(task.partialDelivery, true); assert.equal(task.receipt.messageId, 505);
});

test('actual image submission stops before any worker/status request if its running state cannot be saved', async () => {
  const source = fs.readFileSync(new URL('../../companion/patches/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('    const requestQqImage = async'), end = source.indexOf("    console.log('[self] qq quote context ready", start);
  let submits = 0, queries = 0;
  const context = vm.createContext({ crypto: { randomUUID }, AbortController, AbortSignal, Date,
    qqImageJobs: new Map(), qqImageLastJobs: new Map(), IMAGE_DELIVERY_TIMEOUT_MS: 1000,
    requestImage: async () => { submits++; }, getImageJobStatus: async () => { queries++; },
    qqMessageHistory: { updateImage() {} }, plannedTurn: { plan, stage: async () => { throw Object.assign(Error('disk'), { code: 'action-save-failed' }); } } });
  const submit = vm.runInContext(source.slice(start, end) + '\nrequestQqImage;', context);
  const result = await submit({ recipient: '111111', request: 'synthetic', accountId: 'bot-a', plannedTurn: context.plannedTurn });
  assert.equal(result.errorCode, 'action-save-failed'); assert.equal(submits, 0); assert.equal(queries, 0);
});
