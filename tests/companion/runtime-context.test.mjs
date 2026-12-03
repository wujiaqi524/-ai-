import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRuntimeContext, formatRuntimeContext, runtimeEvidenceFromHistory } from '../../companion/app/runtime-context.mjs';

const scope = { accountId: 'fixture-bot', histKey: 'qq:111111' };
const now = 10000;
const own = value => ({ scope, value });
const build = extra => buildRuntimeContext({ scope, now, ...extra });
const selected = (id = 'voice-a', revision = 2) => ({ voice: { id, label: '少女' }, revision, personalRevision: 1 });
const receipt = extra => ({ type: 'voice', messageId: 123, confirmedAt: 9000, ...extra });

test('missing observations stay unknown instead of assuming text mode, default voice or no tasks', () => {
  const state = build();
  for (const key of ['input', 'voice', 'replyMode', 'plan', 'lastDelivery', 'tasks']) assert.equal(state[key].state, 'unknown', key);
  for (const value of Object.values(state.capabilities)) assert.equal(value.state, 'unknown');
});

test('voice input, saved text mode and a one-shot voice plan are distinct facts', () => {
  const state = build({ input: own({ hasText: false, hasAudio: true, hasImages: true, recognition: 'transcribed' }),
    voiceProfile: own(selected()), replyMode: own({ ready: true, mode: 'text', revision: 4 }),
    turnPlan: own({ voice: true, voiceReason: 'explicit', image: 'gallery' }) });
  assert.equal(state.input.audio, true); assert.equal(state.input.text, false);
  assert.equal(state.input.images, true); assert.equal(state.input.recognition, 'transcribed');
  assert.equal(state.voice.id, 'voice-a'); assert.equal(state.voice.source, 'personal-selection');
  assert.equal(state.replyMode.mode, 'text'); assert.equal(state.plan.output, 'voice');
  assert.equal(state.plan.state, 'planned'); assert.equal(state.lastDelivery.state, 'unknown');
});

test('a foreign account, foreign peer or unscoped evidence cannot populate any section', () => {
  for (const origin of [{ ...scope, accountId: 'other-bot' }, { ...scope, histKey: 'qq:222222' }, undefined]) {
    const evidence = value => ({ scope: origin, value });
    const state = build({ input: evidence({ hasAudio: true }), voiceProfile: evidence(selected('other-voice')),
      replyMode: evidence({ ready: true, mode: 'voice', revision: 1 }), turnPlan: evidence({ voice: true }),
      deliveries: [evidence(receipt())], tasks: evidence([{ kind: 'image', state: 'generating' }]),
      capabilities: evidence({ voice: { available: true, verification: 'actual-use' } }) });
    for (const key of ['input', 'voice', 'replyMode', 'plan', 'lastDelivery', 'tasks']) assert.equal(state[key].state, 'unknown', key);
    assert.equal(state.capabilities.voice.state, 'unknown');
    assert.notEqual(state.scopeRef, buildRuntimeContext({ scope: { ...scope, accountId: 'other' }, now }).scopeRef);
  }
});

test('failed readbacks and failed recognition do not invent a saved setting or heard content', () => {
  const state = build({ voiceProfile: own({ ...selected(), ready: false }),
    replyMode: own({ ready: false, mode: 'voice', revision: 9 }),
    input: own({ hasText: false, hasAudio: true, hasImages: false, recognition: 'failed' }) });
  assert.equal(state.voice.state, 'unknown'); assert.equal(state.replyMode.state, 'unknown');
  assert.equal(state.input.recognition, 'failed'); assert.equal(state.input.audio, true);
});

test('confirmed receipts, not order, select the most recent delivery and never imply playback completion', () => {
  const state = build({ voiceProfile: own(selected('current-voice')),
    deliveries: [own(receipt({ voice: { id: 'sent-voice', label: '原声音' } })),
      own(receipt({ type: 'text', confirmedAt: 8000, messageId: -7 }))] });
  assert.equal(state.lastDelivery.type, 'voice'); assert.equal(state.lastDelivery.voice.id, 'sent-voice');
  assert.equal(state.lastDelivery.playback, 'unknown'); assert.equal(state.voice.id, 'current-voice');
  assert.equal(build({ deliveries: [own(receipt())], voiceProfile: own(selected()) }).lastDelivery.voice, null);
});

test('missing receipt IDs, failed sends, unconfirmed sends and future timestamps are not delivery proof', () => {
  for (const value of [receipt({ messageId: 0 }), receipt({ messageId: undefined }), receipt({ ok: false }),
    receipt({ state: 'failed' }), receipt({ state: 'unconfirmed' }), receipt({ confirmedAt: 10001 }),
    receipt({ confirmedAt: 0 }), receipt({ confirmedAt: '9000' }), receipt({ type: 'notification' })]) {
    assert.equal(build({ deliveries: [own(value)] }).lastDelivery.state, 'unknown');
  }
  assert.equal(build({ deliveries: [own(receipt({ messageId: '-42' }))] }).lastDelivery.state, 'confirmed');
});

test('task failures are retained, a sent flag needs a matching receipt and a read empty list is distinct from unknown', () => {
  const state = build({ tasks: own([{ kind: 'voice', state: 'generating' }, { kind: 'image', state: 'failed' },
    { kind: 'image', state: 'sent' }, { kind: 'voice', state: 'sent', receipt: receipt({ type: 'image' }) },
    { kind: 'voice', state: 'sent', jobId: 'task-a', receipt: receipt({ jobId: 'task-a' }) }, { kind: 'image', state: 'cancelled' }]) });
  assert.deepEqual(state.tasks.items.map(row => row.state), ['generating', 'failed', 'unconfirmed', 'unconfirmed', 'sent', 'cancelled']);
  assert.equal(state.tasks.items[0].active, true); assert.equal(state.tasks.items[1].active, false);
  assert.equal(state.tasks.items[4].deliveryConfirmed, true);
  assert.equal(state.tasks.items[2].active, null);
  assert.deepEqual(build({ tasks: own([]) }).tasks.items, []); assert.equal(build().tasks.state, 'unknown');
});

test('an older task receipt from the same peer cannot confirm the current task', () => {
  for (const jobId of ['new-task', undefined]) {
    const state = build({ tasks: own([{ kind: 'voice', state: 'sent', jobId,
      receipt: receipt({ jobId: 'old-task' }) }]) });
    assert.equal(state.tasks.items[0].state, 'unconfirmed');
    assert.equal(state.tasks.items[0].deliveryConfirmed, false);
  }
});

test('files alone never prove an available capability; explicit unavailable and actual use remain distinct', () => {
  const state = build({ capabilities: own({ voice: { available: true, verification: 'files-only' },
    recognition: { available: true, verification: 'actual-use' },
    image: { available: false, verification: 'runtime-check' }, web: { available: true } }) });
  assert.equal(state.capabilities.voice.state, 'unknown'); assert.equal(state.capabilities.recognition.state, 'available');
  assert.equal(state.capabilities.image.state, 'unavailable'); assert.equal(state.capabilities.web.state, 'unknown');
});

test('a new snapshot reflects changed settings without mutating a previously built snapshot', () => {
  const value = selected(); const evidence = { voiceProfile: own(value) };
  const before = build(evidence); value.voice.id = 'voice-b'; value.revision = 3;
  const after = build(evidence);
  assert.equal(before.voice.id, 'voice-a'); assert.equal(after.voice.id, 'voice-b'); assert.equal(after.voice.revision, 3);
  assert.throws(() => { before.voice.id = 'altered'; }, TypeError); assert(Object.isFrozen(before.capabilities));
});

test('default readbacks are labelled as defaults instead of pretending the user selected them', () => {
  const state = build({ voiceProfile: own({ ...selected(), personalRevision: 0 }),
    replyMode: own({ ready: true, mode: 'text', revision: 0 }) });
  assert.equal(state.voice.source, 'global-default'); assert.equal(state.replyMode.source, 'mode-default');
});

test('formatting includes only projected facts, excluding tokens, private prose, raw IDs and instructions in extra fields', () => {
  const secret = 'PRIVATE_FIXTURE_CANARY';
  const block = formatRuntimeContext({ scope, now, apiKey: secret, history: secret,
    voiceProfile: own({ ...selected(), apiKey: secret, voice: { ...selected().voice, path: secret } }),
    input: own({ hasAudio: true, recognition: 'transcribed', transcript: secret }),
    deliveries: [own(receipt({ content: secret, accessToken: secret }))],
    tasks: own([{ kind: 'image', state: 'failed', error: secret }]) });
  assert(block.startsWith('【运行时状态】\n')); assert(!block.includes(secret));
  assert(!block.includes(scope.accountId)); assert(!block.includes(scope.histKey));
  const json = JSON.parse(block.split('\n')[1]); assert.equal(json.voice.id, 'voice-a');
  assert.equal(json.lastDelivery.state, 'confirmed'); assert(block.includes('不证明用户已听完或看过'));
});

test('invalid scope or time is rejected without guessing the active conversation', () => {
  for (const invalid of [undefined, {}, { accountId: '', histKey: 'qq:111111' },
    { accountId: 'bot', histKey: 'group:111111' }]) assert.throws(() => buildRuntimeContext({ scope: invalid, now }), TypeError);
  assert.throws(() => build({ now: NaN }), TypeError); assert.throws(() => build({ deliveries: {} }), TypeError);
});

test('history adapter uses only current scoped input and confirmed scoped delivery rows', () => {
  const history = [
    { role: 'assistant', qqAccountId: scope.accountId, deliveryReceipts: [receipt({ type: 'text', confirmedAt: 8000 })] },
    { role: 'assistant', deliveryReceipts: [receipt({ confirmedAt: 9500 })] },
    { role: 'user', qqAccountId: scope.accountId, content: '[语音]', audio: { parts: [{ status: 'transcribed' }] } },
    { role: 'user', qqAccountId: 'other-bot', content: 'FOREIGN', vision: {} },
    { role: 'user', qqAccountId: scope.accountId, content: 'REVOKED', vision: {}, authorizationRevoked: true },
  ];
  const state = buildRuntimeContext(runtimeEvidenceFromHistory({ scope, history, now }));
  assert.equal(state.input.audio, true); assert.equal(state.input.text, false);
  assert.equal(state.input.images, false); assert.equal(state.lastDelivery.type, 'text');
});

test('history adapter refreshes image completion and never revives a stranded task after restart', () => {
  const message = { role: 'user', qqAccountId: scope.accountId, content: '[图片]', vision: { state: 'unavailable' },
    imageRequest: { jobId: 'image-a', state: 'generating' } };
  const args = { scope, now, history: [message] };
  const state = () => buildRuntimeContext(runtimeEvidenceFromHistory(args));
  assert.equal(state().input.images, true); assert.equal(state().tasks.items[0].state, 'unconfirmed');
  args.activeImage = { jobId: 'image-a', inputRecord: { message }, status: { state: 'generating' } };
  assert.equal(state().tasks.items[0].state, 'generating');
  message.imageRequest = { jobId: 'image-a', state: 'sent', receipt: { messageId: 99, confirmedAt: 9000 } };
  args.activeImage.status = message.imageRequest;
  assert.equal(state().tasks.items[0].deliveryConfirmed, true); assert.equal(state().lastDelivery.type, 'image');
});

test('history adapter preserves skipped tasks and does not rewrite a conflicting receipt job ID', () => {
  const message = { role: 'user', qqAccountId: scope.accountId, content: '图',
    imageRequest: { jobId: 'new-task', state: 'skipped' } };
  const args = { scope, now, history: [message] };
  const state = () => buildRuntimeContext(runtimeEvidenceFromHistory(args));
  assert.equal(state().tasks.items[0].state, 'skipped');
  message.imageRequest = { jobId: 'new-task', state: 'sent', receipt: receipt({ type: 'image', jobId: 'old-task' }) };
  assert.equal(state().tasks.items[0].state, 'unconfirmed');
  args.activeImage = { jobId: 'other-task', inputRecord: { message }, status: { state: 'sent' } };
  assert.equal(state().tasks.items[0].deliveryConfirmed, false);
});
