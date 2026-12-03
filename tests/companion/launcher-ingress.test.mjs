import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash, createHmac } from 'node:crypto';

const scriptUrl = new URL('../../scripts/configure-onebot-ingress.mjs', import.meta.url);
const source = fs.readFileSync(scriptUrl, 'utf8').replace(/^import .*;\r?\n/gmu, '')
  .replaceAll('import.meta.url', JSON.stringify(scriptUrl.href));
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

async function run(args, { token = '', probeAccepted = true, wrongIdentity = false } = {}) {
  const binding = { selfId: wrongIdentity ? '99999' : '12345', apiBase: 'http://127.0.0.1:3000', secret: 'a'.repeat(64) };
  let config = { network: { httpClients: [{ name: 'test', enable: true,
    url: 'http://127.0.0.1:9527/self/api/qq/onebot/account', token }] } };
  const mutations = [], calls = [], reports = [];
  let events = 0;
  const fakeFs = {
    readFileSync: file => file.endsWith('webui.json') ? JSON.stringify({ port: 6099, token: 'test-webui' })
      : JSON.stringify({ schemaVersion: 1, accounts: { account: binding } }),
    existsSync: () => true, readdirSync: () => [],
    mkdirSync: () => mutations.push('backup'), writeFileSync: () => {}, copyFileSync: () => {},
  };
  const fakeFetch = async (url, options) => {
    const endpoint = new URL(url).pathname; calls.push(endpoint);
    const body = JSON.parse(options.body);
    let result;
    if (endpoint === '/api/auth/login') result = { data: { Credential: 'fixture-session' } };
    else if (endpoint === '/api/OB11Config/GetConfig') result = { code: 0, data: structuredClone(config) };
    else if (endpoint === '/self/api/qq-get') result = { value: { accounts: [{ id: 'account', enabled: true, apiBase: binding.apiBase }] } };
    else if (endpoint === '/get_login_info') result = { retcode: 0, data: { user_id: 12345 } };
    else if (endpoint === '/api/OB11Config/SetConfig') { mutations.push('set-config'); config = JSON.parse(body.config); result = { code: 0 }; }
    else if (endpoint === '/self/api/access-status') result = { value: { ingress: { authenticatedEvents: events } } };
    else if (endpoint === '/self/api/qq/onebot/account') {
      assert.equal(body.post_type, 'meta_event'); assert.equal(body.meta_event_type, 'heartbeat');
      assert.equal(body.message, undefined);
      assert.equal(options.headers['x-signature'], 'sha1=' + createHmac('sha1', binding.secret).update(options.body).digest('hex'));
      if (probeAccepted) events++;
      result = {};
    } else throw Error('Unexpected endpoint: ' + endpoint);
    return { ok: true, json: async () => result };
  };
  const execute = new AsyncFunction('fs', 'path', 'fileURLToPath', 'randomBytes', 'createHash', 'createHmac',
    'atomicRegistryWrite', 'process', 'fetch', 'console', 'resolveNapcatWebuiPort', source);
  try {
    await execute(fakeFs, path, fileURLToPath, randomBytes, createHash, createHmac,
      () => mutations.push('write-binding'), { argv: ['node', 'script', ...args], exit: code => { throw Error('exit:' + code); } },
      fakeFetch, { log: s => reports.push(JSON.parse(s)) }, () => 6099);
    return { mutations, calls, reports };
  } catch (error) { error.mutations = mutations; throw error; }
}

test('missing callback signature is diagnosed without writing in check mode', async () => {
  await assert.rejects(run(['--check']), e => e.message === 'exit:1' && e.mutations.length === 0);
});
test('repair writes backup and binding, updates NapCat, then verifies signed callback', async () => {
  const r = await run(['--apply', '--probe']);
  assert.deepEqual(r.mutations, ['backup', 'write-binding', 'set-config']);
  assert.equal(r.reports.at(-1).callbackAuthenticationVerified, true);
  assert.equal(r.reports.at(-1).realQqMessageVerified, false);
});
test('repeated launch is idempotent and still verifies authentication', async () => {
  const r = await run(['--apply', '--probe'], { token: 'a'.repeat(64) });
  assert.deepEqual(r.mutations, []);
  assert.equal(r.reports.at(-1).callbackAuthenticationVerified, true);
});
test('HTTP success cannot hide rejected callback authentication', async () => {
  await assert.rejects(run(['--check', '--probe'], { token: 'a'.repeat(64), probeAccepted: false }), /authentication probe failed/u);
});
test('different logged in bot cannot silently replace the identity binding', async () => {
  await assert.rejects(run(['--apply'], { wrongIdentity: true }), e => /binding differs/u.test(e.message) && e.mutations.length === 0);
});
