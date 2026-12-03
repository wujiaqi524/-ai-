import test from 'node:test';
import assert from 'node:assert/strict';
import { checkVoiceReadiness } from '../companion/app/voice-readiness.mjs';

const runtime = { loadedAt: 'fixture', enabled: true, speech: { reviewed: true, identityVerified: true } };
function transport({ status = runtime, login = true, offline = false } = {}) {
  const paths = [];
  const fetchFn = async (url, options) => {
    paths.push(new URL(url).pathname);
    assert.equal(options.method, 'POST');
    let body;
    if (url.endsWith('/voice-status')) body = { ok: true, value: status };
    else if (url.endsWith('/qq-get')) body = { ok: true, value: { accounts: [{ enabled: true, apiBase: 'http://qq.invalid', accessToken: 'private-fixture-token' }] } };
    else if (url.endsWith('/get_login_info')) {
      assert.equal(options.headers.authorization, 'Bearer private-fixture-token');
      if (offline) throw Error('refused');
      body = { retcode: login ? 0 : 1, data: login ? { user_id: 12345 } : null };
    } else assert.fail('Readiness must never call any other endpoint');
    return { ok: true, json: async () => body };
  };
  return { paths, fetchFn };
}

test('ready means ready for user test, not proof of real delivery; credentials are absent', async () => {
  const fake = transport();
  const result = await checkVoiceReadiness({ fetchFn: fake.fetchFn });
  assert.equal(result.ready, true);
  assert.equal(result.stage, 'ready-for-user-test');
  assert.ok(!JSON.stringify(result).includes('private-fixture-token'));
  assert.deepEqual(fake.paths, ['/self/api/voice-status', '/self/api/qq-get', '/get_login_info']);
});

test('distinguishes disabled voice, old runtime, unavailable QQ and no login', async () => {
  assert.equal((await checkVoiceReadiness({ fetchFn: transport({ status: { ...runtime, enabled: false } }).fetchFn })).stage, 'voice-disabled');
  assert.equal((await checkVoiceReadiness({ fetchFn: transport({ status: {} }).fetchFn })).stage, 'chat-runtime');
  for (const options of [{ offline: true }, { login: false }]) {
    const result = await checkVoiceReadiness({ fetchFn: transport(options).fetchFn });
    assert.equal(result.stage, 'qq-connection');
    assert.equal(result.speechReady, true);
    assert.equal(result.ready, false);
  }
});

test('bounds a stuck response body even if it ignores abort', async () => {
  const result = await checkVoiceReadiness({ timeoutMs: 20, fetchFn: async () => ({ ok: true, json: () => new Promise(() => {}) }) });
  assert.equal(result.stage, 'chat-runtime');
});
