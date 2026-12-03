import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createMediaTransportGate } from '../../companion/app/media-transport.mjs';
import { createSelfieHandler } from '../../companion/app/selfie.mjs';
import { deliverManualVoiceReply } from '../../companion/app/reply-voice.mjs';
import { requestImage } from '../../companion/app/image-client.mjs';

globalThis.fetch = () => { throw Error('Live network forbidden'); };
const response = data => ({ ok: true, status: 200, json: async () => data });
const unavailable = () => Object.assign(Error('Fixture unavailable'), { code: 'transport-unavailable', reason: 'offline' });
function transport() {
  const values = { online: true, identity: '12345', accounts: [
    { id: 'bot-a', apiBase: 'http://bot-a.invalid', accessToken: 'token-a', enabled: true },
    { id: 'bot-b', apiBase: 'http://bot-b.invalid', accessToken: 'token-b', enabled: true },
  ] };
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, 'error');
    if (url.endsWith('/qq-get')) return response({ ok: true, value: { accounts: values.accounts } });
    assert.equal(options.headers.authorization, 'Bearer token-' + (url.includes('bot-a') ? 'a' : 'b'));
    if (url.endsWith('/get_login_info')) return response({ retcode: 0, status: 'ok', data: { user_id: values.identity } });
    if (url.endsWith('/get_status')) return response({ retcode: 0, status: 'ok', data: { online: values.online, good: true } });
    assert.fail('Unexpected endpoint: ' + url);
  };
  const gate = options => createMediaTransportGate({ fetchFn, ...options });
  return { values, calls, fetchFn, gate };
}

test('explicit account probes only its configured bot; ambiguous legacy requests fail closed', async () => {
  const f = transport();
  await assert.rejects(f.gate({}).assertReady(), error => error.reason === 'account-ambiguous');
  f.calls.length = 0;
  const cfg = await f.gate({ accountId: 'bot-b' }).assertReady();
  assert.equal(cfg.apiBase, 'http://bot-b.invalid');
  assert.ok(!f.calls.some(url => url.includes('bot-a.invalid')));
  assert.equal(f.calls.length, 3);
});

test('missing, disabled and duplicate account IDs never fall back to an online bot', async () => {
  const f = transport();
  await assert.rejects(f.gate({ accountId: 'absent' }).assertReady(), { code: 'transport-unavailable' });
  f.values.accounts[0].enabled = false;
  await assert.rejects(f.gate({ accountId: 'bot-a' }).assertReady(), { code: 'transport-unavailable' });
  f.values.accounts.push({ ...f.values.accounts[1] });
  await assert.rejects(f.gate({ accountId: 'bot-b' }).assertReady(), error => error.reason === 'account-ambiguous');
  assert.ok(f.calls.every(url => url.endsWith('/qq-get')));
});

test('legacy single-account calls still work, but a stale originating account is rejected before probing', async () => {
  const f = transport(); f.values.accounts.pop();
  assert.equal((await f.gate({}).assertReady()).id, 'bot-a');
  f.calls.length = 0;
  await assert.rejects(f.gate({ accountId: 'bot-a', expectedAccount: {
    id: 'bot-a', apiBase: 'http://old.invalid', accessToken: 'token-a',
  } }).assertReady(), error => error.reason === 'account-changed');
  assert.ok(f.calls.every(url => url.endsWith('/qq-get')));
});

test('every check is fresh, binds bot identity and rejects reconfiguration or expiry', async () => {
  for (const change of ['offline', 'identity', 'config', 'expiry']) {
    const f = transport(); let now = 100;
    const gate = f.gate({ accountId: 'bot-a', maxAgeMs: 100, now: () => now });
    await gate.assertReady();
    if (change === 'offline') f.values.online = false;
    if (change === 'identity') f.values.identity = '67890';
    if (change === 'config') f.values.accounts[0].apiBase = 'http://bot-b.invalid';
    if (change === 'expiry') now = 200;
    await assert.rejects(gate.assertReady(), { code: 'transport-unavailable' });
  }
});

test('stuck configuration, request and body are bounded; errors omit credentials and raw details', async () => {
  for (const stage of ['config', 'request', 'body']) {
    const f = transport();
    const gate = f.gate({ accountId: 'bot-a', timeoutMs: 20,
      ...(stage === 'config' ? { getAccounts: () => new Promise(() => {}) } : {}),
      fetchFn: stage === 'config' ? f.fetchFn : async () => stage === 'request'
        ? new Promise(() => {}) : { ok: true, json: () => new Promise(() => {}) },
    });
    await assert.rejects(gate.assertReady(), error => error.code === 'transport-unavailable' && error.reason === 'probe-timeout'
      && !error.message.includes('token'));
  }
});

test('cancellation while probing stops the task and late configuration cannot issue probes', async () => {
  const f = transport(), controller = new AbortController(); let release;
  const gate = f.gate({ accountId: 'bot-a', getAccounts: () => new Promise(resolve => { release = resolve; }) });
  const pending = gate.assertReady({ signal: controller.signal });
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  release(f.values.accounts);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.calls, []);
});

function imageHarness(overrides = {}) {
  const events = { renders: 0, sends: 0, receipts: 0, probes: 0 };
  const handler = createSelfieHandler({
    log() {}, listImages: () => ['fixture.png'], engineStatus: () => ({ available: true }), generationProgress: () => null,
    understandingStatus: () => ({}), loadUsers: () => ({ owner: '111111', defaultRole: 'none' }),
    lastDelivery: () => null, recentDeliveries: () => [], deliveryForJob: () => null,
    chooseImage: async () => ({ file: 'fixture.png', description: 'fixture image' }), describeImage: async () => 'fixture image',
    readImage: () => Buffer.from('fixture'), recordDelivery: () => { events.receipts++; },
    generateImage: async () => { events.renders++; return { file: 'fixture.png', bytes: Buffer.from('fixture') }; },
    createTransportGate: () => ({ assertReady: async () => { events.probes++; return { id: 'bot-b', apiBase: 'http://bot-b.invalid', accessToken: 'fixture' }; } }),
    fetch: async (url, options) => {
      events.sends++; assert.equal(url, 'http://bot-b.invalid/send_private_msg');
      assert.equal(options.headers.authorization, 'Bearer fixture');
      return response({ retcode: 0, data: { message_id: 555 } });
    }, ...overrides,
  });
  const call = url => new Promise(resolve => {
    const res = { writeHead(status) { this.status = status; }, end(body) { resolve({ status: this.status, ...JSON.parse(body) }); } };
    handler({ method: 'GET', url }, res);
  });
  return { events, call };
}

test('offline image is terminal before render, and reconnect cannot replay the same job', async () => {
  let online = false;
  const f = imageHarness({ createTransportGate: () => ({ assertReady: async () => {
    if (!online) throw unavailable();
    return { id: 'bot-b', apiBase: 'http://bot-b.invalid', accessToken: 'fixture' };
  } }) });
  const id = randomUUID(), url = `/selfie?to=111111&account=bot-b&prompt=fixture&job=${id}`;
  const failed = await f.call(url);
  assert.equal(failed.error.code, 'transport-unavailable');
  assert.equal(failed.state, 'failed');
  assert.equal(f.events.renders, 0); assert.equal(f.events.sends, 0);
  online = true;
  assert.equal((await f.call(url)).status, 409);
  assert.equal(f.events.renders, 0);
  assert.equal((await f.call(url.replace(id, randomUUID()))).state, 'sent');
});

test('image drop before sending is unsent; confirmed delivery uses bound bot and rechecks twice', async () => {
  let calls = 0;
  const f = imageHarness({ createTransportGate: () => ({ assertReady: async () => {
    if (++calls > 1) throw unavailable();
    return { id: 'bot-b', apiBase: 'http://bot-b.invalid' };
  } }) });
  const result = await f.call(`/selfie?to=111111&prompt=fixture&job=${randomUUID()}`);
  assert.equal(result.error.code, 'transport-unavailable');
  assert.equal(f.events.renders, 1); assert.equal(f.events.sends, 0); assert.equal(f.events.receipts, 0);
  const normal = imageHarness();
  const sent = await normal.call(`/selfie?to=111111&prompt=fixture&job=${randomUUID()}`);
  assert.equal(sent.accountId, 'bot-b');assert.equal(normal.events.probes, 2);assert.equal(normal.events.sends, 1);
});

test('image send interruption stays unconfirmed and never retries or writes a success receipt', async () => {
  const f = imageHarness({ fetch: async () => { throw Error('connection reset'); } });
  const id = randomUUID(), url = `/selfie?to=111111&prompt=fixture&job=${id}`;
  const result = await f.call(url);
  assert.equal(result.state, 'unconfirmed');assert.equal(result.error.code, 'delivery_unconfirmed');
  assert.equal(result.failureStage, 'delivering');assert.equal(f.events.receipts, 0);
  assert.equal((await f.call(url)).status, 409);
});

test('image authorization revoked during render prevents send and receipt recovery cannot cross accounts', async () => {
  let authorized = true;
  const f = imageHarness({ loadUsers: () => ({ owner: '222222', roles: { '111111': authorized ? 'user' : 'none' }, grants: { '111111': { generate: true } } }),
    generateImage: async () => { authorized = false; return { file: 'fixture.png', bytes: Buffer.from('fixture') }; } });
  const result = await f.call(`/selfie?to=111111&prompt=fixture&job=${randomUUID()}`);
  assert.equal(result.error.code, 'authorization-revoked');assert.equal(f.events.sends, 0);
  const recovery = imageHarness({ deliveryForJob: () => ({ messageId: 444, accountId: 'bot-a' }) });
  const old = await recovery.call(`/selfie?to=111111&account=bot-b&job=${randomUUID()}`);
  assert.equal(old.state, 'unconfirmed');assert.equal(recovery.events.sends, 0);
});
test('new user cannot start generation, unknown role cannot select, and bot scope is checked before image work', async () => {
  const users = { owner: '222222', roles: { '111111': 'user' }, memberScopes: { '111111': ['bot-a'] } };
  const f = imageHarness({ loadUsers: () => users });
  assert.equal((await f.call(`/selfie?to=111111&account=bot-a&prompt=fixture&job=${randomUUID()}`)).status, 403);
  assert.equal((await f.call(`/selfie?to=111111&account=bot-b&job=${randomUUID()}`)).status, 403);
  const inferred = await f.call(`/selfie?to=111111&job=${randomUUID()}`);
  assert.equal(inferred.error.code, 'authorization-revoked');
  users.roles['111111'] = 'invented-role';
  assert.equal((await f.call(`/selfie?to=111111&account=bot-a&job=${randomUUID()}`)).status, 403);
  assert.equal(f.events.renders, 0); assert.equal(f.events.sends, 0);
});

const identity = { id: 'fixture', sha256: 'fixture-hash' };
const voiceOptions = overrides => ({ userText: '发条语音', replyText: '你好呀', histKey: 'qq:111111',
  verifySpeech: async () => ({ state: 'matched' }),
  getSettings: () => ({ enabled: true, delivery: 'chat', maxChars: 120, timeoutMs: 1000 }),
  getProfile: () => ({ schemaVersion: 1, mode: 'single', switchingEnabled: false, voice: identity, reviews: { speech: { status: 'approved' } } }),
  synthesize: async () => ({ jobId: 'fixture', savedVoice: identity }), encode: async () => ({ file: 'fixture.silk', durationMs: 1000 }),
  sendVoice: async () => ({ ok: true, messageId: 777 }), ...overrides });

test('offline voice never synthesizes or falls back to a duplicate send', async () => {
  let starts = 0, sends = 0;
  const result = await deliverManualVoiceReply(voiceOptions({ checkTransport: async () => { throw unavailable(); },
    synthesize: async () => { starts++; }, sendVoice: async () => { sends++; } }));
  assert.equal(result.state, 'not-sent');assert.equal(starts, 0);assert.equal(sends, 0);
});

test('voice rechecks actual queue start and pre-send; disconnect at either stage prevents delivery', async () => {
  for (const failedStage of ['before-start', 'before-send']) {
    const stages = []; let sends = 0;
    const result = await deliverManualVoiceReply(voiceOptions({
      checkTransport: async ({ stage }) => { stages.push(stage); if (stage === failedStage) throw unavailable(); },
      synthesize: async (_, { beforeStart, signal }) => { await beforeStart(signal); return { jobId: 'fixture', savedVoice: identity }; },
      sendVoice: async () => { sends++; },
    }));
    assert.equal(result.state, 'not-sent');assert.equal(sends, 0);assert.ok(stages.includes(failedStage));
  }
});

test('voice network reset after send begins stays unconfirmed even if a new turn arrives', async () => {
  let current = true, sends = 0;
  const result = await deliverManualVoiceReply(voiceOptions({ turnGuard: { isCurrent: () => current },
    sendVoice: async () => { sends++;current = false;throw Error('connection reset'); } }));
  assert.equal(result.state, 'unconfirmed');assert.equal(sends, 1);
});

test('image client forwards only configured account reference and TTL, and preserves unconfirmed terminal result', async () => {
  const id = randomUUID();let submissions = 0;
  const result = await requestImage({ recipient: '111111', accountId: 'bot-b', prompt: 'fixture', jobId: id, pollIntervalMs: 0,
    timeoutMs: 5000 }, { fetchFn: async input => {
      const url = new URL(input);
      if (url.pathname === '/selfie') { submissions++;assert.equal(url.searchParams.get('account'), 'bot-b');
        assert.equal(url.searchParams.get('maxAgeMs'), '5000');throw Error('lost response'); }
      return response({ ok: true, progress: { state: 'unconfirmed', error: { code: 'delivery_unconfirmed' } } });
    } });
  assert.equal(result.state, 'unconfirmed');assert.equal(submissions, 1);
});
