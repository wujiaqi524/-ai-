import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { collectServiceStatus, inspectLocalAudioTool } from '../../companion/app/service-status.mjs';
import { checkRuntime } from '../../scripts/check-runtime.mjs';
import { inspectChatModelSettings } from '../../companion/app/model-settings.mjs';

globalThis.fetch = () => { throw Error('Live network forbidden'); };
test('model settings resolve the real call defaults without returning unrelated configuration or dispatching', async () => {
  let calls = 0;
  const selection = { provider: 'fixture', model: 'fixture-model' };
  const result = await inspectChatModelSettings({ resolveCallConfig: async (options, signal) => {
    calls++; assert.equal(options.maxTokens, 2048); assert.ok(signal);
    return { ...options, reasoningEffort: 'high', apiKey: 'SECRET_CANARY', privateState: 'PRIVATE_CANARY' };
  } }, selection);
  assert.equal(calls, 1); assert.equal(result.reasoningEffort, 'high'); assert.equal(result.temperature, null);
  assert.equal(result.settingsChanged, false); assert.equal(result.modelCalls, 0);
  assert.doesNotMatch(JSON.stringify(result), /SECRET_CANARY|PRIVATE_CANARY|apiKey/);
});
test('missing reasoning metadata remains unknown rather than guessed from model name', async () => {
  const selection = { provider: 'fixture', model: 'fixture-model' };
  const result = await inspectChatModelSettings({ resolveCallConfig: async options => options }, selection);
  assert.equal(result.reasoningEffort, null); assert.equal(result.topP, null);
  assert.equal((await inspectChatModelSettings({}, selection)).state, 'unavailable');
});
test('failed, mismatched and hanging settings lookups return bounded sanitized uncertainty', async () => {
  const selection = { provider: 'fixture', model: 'fixture-model' };
  for (const resolveCallConfig of [async () => { throw Error('SECRET'); }, async () => ({ provider: 'other', model: 'other' }), () => new Promise(() => {})]) {
    const result = await inspectChatModelSettings({ resolveCallConfig }, selection, { timeoutMs: 15 });
    assert.equal(result.state, 'unavailable'); assert.doesNotMatch(JSON.stringify(result), /SECRET|other/);
  }
});
const response = value => ({ ok: true, json: async () => value });
const hang = () => new Promise(() => {});
function fixture() {
  const values = {
    voice: { loadedAt: '2026-11-29T12:00:00Z', engine: 'breeze-local', enabled: true,
      speech: { reviewed: true, identityVerified: true }, recognitionAvailable: false, queue: { active: false, waiting: 0 } },
    accounts: [{ id: 'private-account', enabled: true, apiBase: 'http://qq.invalid', accessToken: 'secret-fixture-token',
      state: { phase: 'connected', nick: 'private-nick' } }],
    scheduler: { version: 'fixture-v1', active: 0, pending: 0, concurrency: 3, busyAgents: 0 },
    storage: { primary: { state: 'saved', pending: 0, savedRevision: 5 }, mirror: { state: 'disabled', pending: 0 } },
    image: { ok: true, portraits: 355, imageUnderstanding: { understood: 355 }, gallerySelection: { version: 'fixture-image-v1' },
      imageGeneration: { available: true, busy: false, referenceGenerationAvailable: true, landscapeGenerationAvailable: true } },
    tool: { engine: 'sensevoice-small-int8-cpu', filesReady: true },
    login: { retcode: 0, status: 'ok', data: { user_id: 12345 } },
    online: { retcode: 0, status: 'ok', data: { online: true, good: true } },
    reception: { version: 'fixture-reception-v1', state: 'ready', reason: 'configuration-consistent',
      readyAccounts: 1, observedMessages: 0, observedMetaEvents: 1, rejectedEvents: 0,
      accounts: [{ ref: createHash('sha256').update('private-account').digest('hex').slice(0, 12), state: 'ready', eventDeliveryVerified: false }] },
    metrics: { version: 'fixture-metrics-v1', samples: 0, modelResponseObserved: false, qqDeliveryObserved: false, realReplyObserved: false },
  };
  const calls = [];
  const fetchFn = async (url, options) => {
    const pathname = new URL(url).pathname;
    calls.push(pathname);
    assert.equal(options.redirect, 'error');
    assert.equal(options.body, pathname === '/health' ? undefined : '{}');
    if (new URL(url).hostname === 'qq.invalid') assert.equal(options.headers.authorization, 'Bearer secret-fixture-token');
    else assert.equal(options.headers.authorization, undefined);
    const key = { '/health': 'image', '/get_login_info': 'login', '/get_status': 'online',
      '/self/api/voice-status': 'voice', '/self/api/qq-get': 'accounts',
      '/self/api/chat-scheduler-status': 'scheduler', '/self/api/chat-storage-status': 'storage', '/self/api/reception-status': 'reception', '/self/api/turn-metrics-status': 'metrics' }[pathname];
    assert.ok(key, 'Unexpected diagnostic side effect: ' + pathname);
    return response(pathname === '/self/api/qq-get' ? { ok: true, value: { accounts: values.accounts } }
      : pathname.startsWith('/self/') ? { ok: true, value: values[key] } : values[key]);
  };
  const options = { fetchFn, getRuntime: () => values.voice, getAccounts: () => values.accounts,
    getScheduler: () => values.scheduler, getStorage: () => values.storage, getReception: () => values.reception, getMetrics: () => values.metrics, getRecognitionTool: () => values.tool };
  return { values, calls, options, fetchFn };
}

test('read-only checks redact identities and distinguish loaded files, integration and real delivery', async () => {
  const f = fixture(), result = await collectServiceStatus(f.options);
  assert.equal(result.readiness.text.canAttempt, true);
  assert.equal(result.readiness.speech.canAttempt, true);
  assert.equal(result.readiness.image.canAttempt, true);
  assert.equal(result.readiness.recognition.available, false);
  assert.equal(result.components.recognition.reason, 'recognition-not-integrated');
  assert.equal(result.components.recognition.tool.filesReady, true);
  assert.equal(result.components.recognition.tool.inferenceVerified, false);
  assert.equal(result.readiness.realDeliveryVerified, false);
  assert.equal(result.components.transport.eventDeliveryVerified, false);
  assert.equal(result.components.chat.modelResponseVerified, false);
  for (const secret of ['secret-fixture-token', 'private-account', 'private-nick', '12345', 'http://qq.invalid']) {
    assert.ok(!JSON.stringify(result).includes(secret), secret);
  }
  assert.deepEqual(f.calls.sort(), ['/get_login_info', '/get_status', '/health']);
});

test('missing local speech binaries cannot pass readiness solely on reviewed voice identity', async () => {
  const f = fixture(); f.values.voice.speech.engineFiles = { ready: false, reason: 'runtime-files-missing-or-unreadable' };
  const result = await collectServiceStatus(f.options);
  assert.equal(result.readiness.text.canAttempt, true); assert.equal(result.readiness.speech.canAttempt, false);
  assert.equal(result.components.speech.reason, 'voice-runtime-files-unavailable');
});

test('online QQ with a broken callback cannot report text readiness', async () => {
  const f = fixture(); f.values.reception.state = 'not-configured';
  f.values.reception.reason = 'callback-signature-mismatch';
  f.values.reception.accounts[0].state = 'not-configured'; f.values.reception.readyAccounts = 0;
  const r = await collectServiceStatus(f.options);
  assert.equal(r.components.transport.state, 'ready');
  assert.equal(r.components.reception.reason, 'callback-signature-mismatch');
  assert.equal(r.readiness.text.canAttempt, false);
});

test('observed incoming messages do not claim outgoing QQ delivery', async () => {
  const f = fixture(); f.values.reception.observedMessages = 1;
  f.values.reception.accounts[0].eventDeliveryVerified = true;
  const r = await collectServiceStatus(f.options);
  assert.equal(r.components.reception.eventDeliveryVerified, true);
  assert.equal(r.components.transport.eventDeliveryVerified, true);
  assert.equal(r.readiness.realDeliveryVerified, false);
});

test('runtime reports model and outgoing receipt evidence independently, with no raw metrics leakage', async () => {
  const f = fixture(); Object.assign(f.values.metrics, { samples: 1, modelResponseObserved: true,
    qqDeliveryObserved: false, realReplyObserved: false, last: { content: 'PRIVATE_BODY' } });
  f.values.reception.accounts[0].eventDeliveryVerified = true;
  let result = await collectServiceStatus(f.options);
  assert.equal(result.components.chat.modelResponseVerified, true);
  assert.equal(result.components.chat.qqDeliveryObserved, false);
  assert.equal(result.readiness.realDeliveryVerified, false);
  assert(!JSON.stringify(result).includes('PRIVATE_BODY'));
  Object.assign(f.values.metrics, { qqDeliveryObserved: true, realReplyObserved: true });
  result = await collectServiceStatus(f.options);
  assert.equal(result.readiness.realDeliveryVerified, true);
});

test('unavailable optional timing diagnostics do not disable otherwise healthy QQ chat', async () => {
  const f = fixture();
  const r = await collectServiceStatus({ ...f.options, getMetrics: () => { throw Error('private-stack'); } });
  assert.equal(r.readiness.text.canAttempt, true);
  assert.equal(r.components.chat.metricsReason, 'service-unavailable');
  assert.equal(r.components.chat.modelResponseVerified, false);
  assert(!JSON.stringify(r).includes('private-stack'));
});

test('shared diagnostic codes are rendered safely for model, storage and image faults', async () => {
  const f = fixture();
  f.values.metrics.lastFailure = { failures: [{ code: 'model-auth', stage: 'generation', label: 'PRIVATE_LABEL', action: 'PRIVATE_ACTION' }] };
  f.values.storage.primary = { state: 'failed', pending: 0, error: { code: 'ENOSPC', stack: 'PRIVATE_STACK' } };
  f.values.image.lastFailure = { code: 'qq-delivery-unknown', stage: 'image', action: 'PRIVATE_ACTION' };
  const r = await collectServiceStatus(f.options);
  assert.equal(r.components.chat.lastFailure.code, 'model-auth');
  assert.equal(r.components.storage.primary.diagnosis.code, 'storage-full');
  assert.equal(r.components.image.lastFailure.deliveryUnknown, true);
  assert(!JSON.stringify(r).includes('PRIVATE'));
});

test('integrated recognition reports loaded input version without claiming real QQ acceptance', async () => {
  const f = fixture();
  f.values.voice.recognitionAvailable = true;
  f.values.voice.recognition = { version: 'qq-audio-input-20261130a', realQQInputVerified: false,
    inferenceVerified: false, privatePath: 'do-not-copy' };
  const result = await collectServiceStatus(f.options);
  assert.equal(result.readiness.recognition.available, true);
  assert.equal(result.components.recognition.loadedVersion, 'qq-audio-input-20261130a');
  assert.equal(result.components.recognition.realQQInputVerified, false);
  assert.equal(result.components.recognition.inferenceVerified, false);
  assert(!JSON.stringify(result).includes('do-not-copy'));
});

test('CLI fallback uses legacy reads and shares the exact collector contract', async () => {
  const f = fixture();
  const result = await collectServiceStatus({ fetchFn: f.fetchFn, getRecognitionTool: () => f.values.tool });
  assert.equal(result.readiness.text.canAttempt, true);
  assert.equal(f.calls.length, 9);
});

test('all enabled QQ accounts are probed independently; offline account cannot borrow another login', async () => {
  const f = fixture();
  f.values.accounts.push({ id: 'offline', enabled: true, apiBase: 'http://offline.invalid' }, { id: 'disabled', enabled: false });
  const fetchFn = async (url, options) => {
    if (new URL(url).hostname === 'offline.invalid') return response({ retcode: 1, status: 'failed' });
    return f.fetchFn(url, options);
  };
  const result = await collectServiceStatus({ ...f.options, fetchFn });
  assert.equal(result.components.transport.state, 'degraded');
  assert.deepEqual(result.components.transport.accounts.map(a => a.state), ['ready', 'offline', 'disabled']);
  assert.equal(result.readiness.text.canAttempt, true);
});

test('QQ offline, unknown online state and authentication errors cannot report send readiness', async () => {
  for (const mode of ['offline', 'unknown', 'authentication']) {
    const f = fixture();
    if (mode === 'offline') f.values.online.data.online = false;
    if (mode === 'unknown') f.values.online.data.good = 'yes';
    const fetchFn = mode === 'authentication' ? async (url, options) => url.includes('qq.invalid')
      ? { ok: false, status: 401 } : f.fetchFn(url, options) : f.fetchFn;
    const result = await collectServiceStatus({ ...f.options, fetchFn });
    assert.equal(result.readiness.text.canAttempt, false, mode);
    if (mode === 'authentication') assert.equal(result.components.transport.accounts[0].reason, 'authentication-error');
  }
});

test('busy queues are healthy; saving and failure remain distinct and block unsafe reload', async () => {
  const f = fixture();
  f.values.scheduler.active = 1; f.values.image.imageGeneration.busy = true;
  let result = await collectServiceStatus(f.options);
  assert.equal(result.components.scheduler.busy, true);
  assert.equal(result.components.image.state, 'ready');
  f.values.storage.primary = { state: 'saving', pending: 1 };
  result = await collectServiceStatus(f.options);
  assert.equal(result.components.storage.state, 'loading');
  assert.equal(result.components.storage.canReload, false);
  f.values.storage.primary = { state: 'failed', pending: 0, error: { stack: 'private-stack', path: 'private-path' } };
  result = await collectServiceStatus(f.options);
  assert.equal(result.components.storage.reason, 'primary-save-failed');
  assert.equal(result.readiness.text.canAttempt, false);
  assert.ok(!JSON.stringify(result).includes('private-'));
});

test('disabled voice and gallery-only availability do not disable ordinary text', async () => {
  const f = fixture(); f.values.voice.enabled = false; f.values.image.imageGeneration.available = false;
  const result = await collectServiceStatus(f.options);
  assert.equal(result.components.speech.state, 'disabled');
  assert.equal(result.components.image.reason, 'gallery-only');
  assert.equal(result.readiness.image.canAttempt, true);
  assert.equal(result.readiness.speech.canAttempt, false);
  assert.equal(result.readiness.text.canAttempt, true);
});

test('missing runtime versions, malformed storage and invalid account addresses fail closed', async () => {
  const f = fixture(); delete f.values.scheduler.version;
  f.values.voice.loadedAt = 'not-a-date'; f.values.storage.primary.pending = 2;
  f.values.accounts[0].apiBase = 'http://user:secret@qq.invalid';
  const result = await collectServiceStatus(f.options);
  assert.equal(result.components.scheduler.reason, 'invalid-response');
  assert.equal(result.components.speech.reason, 'needs-reload');
  assert.equal(result.components.storage.reason, 'invalid-response');
  assert.equal(result.components.transport.accounts[0].reason, 'invalid-api-address');
  assert.equal(result.readiness.text.canAttempt, false);
  assert.deepEqual(f.calls, ['/health']);
});

test('null injected state and malformed JSON return stable errors without stack leakage', async () => {
  const f = fixture();
  const result = await collectServiceStatus({ ...f.options, getAccounts: () => null,
    fetchFn: async () => ({ ok: true, json: async () => { throw new SyntaxError('private-payload'); } }) });
  assert.equal(result.components.transport.reason, 'invalid-response');
  assert.equal(result.components.image.reason, 'invalid-response');
  assert.ok(!JSON.stringify(result).includes('private-payload'));
});

for (const stage of ['request', 'body']) {
  test(`bounded ${stage} timeout leaves other components and QQ probes available`, { timeout: 2000 }, async () => {
    const f = fixture(); let imageSignal;
    const result = await collectServiceStatus({ ...f.options, timeoutMs: 30, totalTimeoutMs: 300,
      fetchFn: async (url, options) => {
        if (url.endsWith('/health')) { imageSignal = options.signal; return stage === 'request' ? hang() : { ok: true, json: hang }; }
        return f.fetchFn(url, options);
      } });
    assert.equal(result.components.image.reason, 'timeout');
    assert.equal(result.components.transport.state, 'ready');
    assert.equal(result.components.chat.state, 'ready');
    assert.equal(imageSignal.aborted, true);
    assert.equal(result.readiness.text.canAttempt, true);
  });
}

test('overall deadline bounds a dependency chain and a hanging getter', { timeout: 2000 }, async () => {
  const f = fixture(), started = performance.now();
  const result = await collectServiceStatus({ ...f.options, timeoutMs: 1000, totalTimeoutMs: 35,
    getStorage: hang, fetchFn: async (url, options) => url.endsWith('/get_status') ? hang() : f.fetchFn(url, options) });
  assert.ok(performance.now() - started < 1000);
  assert.equal(result.components.storage.reason, 'timeout');
  assert.equal(result.components.transport.accounts[0].state, 'degraded');
  assert.equal(result.components.image.state, 'ready');
});

test('tool inspection checks explicit local files without exposing installation paths', () => {
  const checked = [];
  const tool = inspectLocalAudioTool({ root: 'fixture-root', exists: file => { checked.push(file); return true; } });
  assert.equal(checked.length, 4); assert.equal(tool.filesReady, true);
  assert.equal(inspectLocalAudioTool({ root: 'fixture-root', exists: () => false }).filesReady, false);
  assert.ok(!JSON.stringify(tool).includes('fixture-root'));
});

test('CLI distinguishes core failure, optional degradation and all-ready without content generation', async () => {
  const f = fixture(); const status = await collectServiceStatus(f.options);
  const options = { inspectPatch: () => ({ current: true }), fetchFn: async () => response({ ok: true, value: status }) };
  assert.equal((await checkRuntime(options)).exitCode, 2);
  status.readiness.recognition.available = true;
  assert.equal((await checkRuntime(options)).exitCode, 0);
  status.readiness.text.canAttempt = false;
  assert.equal((await checkRuntime(options)).exitCode, 1);
});

test('CLI detects an outdated loaded API even when disk patch is current', async () => {
  const status = await collectServiceStatus(fixture().options);
  const report = await checkRuntime({ inspectPatch: () => ({ current: true }),
    fetchFn: async () => ({ ok: false, status: 404 }), collect: async () => status });
  assert.equal(report.runtimeApi.reason, 'needs-reload');
  assert.equal(report.source, 'local-fallback');
  assert.equal(report.exitCode, 1);
  assert.equal(report.readiness.text.canAttempt, true);
});

test('CLI bounds a stuck aggregate response body before its read-only fallback', { timeout: 2000 }, async () => {
  const status = await collectServiceStatus(fixture().options);
  const report = await checkRuntime({ inspectPatch: () => ({ current: true }), timeoutMs: 20,
    fetchFn: async () => ({ ok: true, json: hang }), collect: async () => status });
  assert.equal(report.runtimeApi.reason, 'timeout'); assert.equal(report.exitCode, 1);
});
