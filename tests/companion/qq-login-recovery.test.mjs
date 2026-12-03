import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { recoverConfiguredQqLogin, resolveManagedQqWebui } from '../../companion/app/qq-login-recovery.mjs';

const root = 'C:\\ProgramData\\NapCatQQ Desktop\\components';
const snapshot = (online = false) => ({ processes: [
  { pid: 1, parent: 99, exe: 'E:\\NapCatQQ-Desktop.exe', started: 'a' },
  { pid: 2, parent: 1, exe: root + '\\NapCatQQ\\NapCatWinBootMain.exe', started: 'b' },
  { pid: 3, parent: 2, exe: root + '\\QQ\\versions\\fixture\\QQ.exe', started: 'c' },
  { pid: 4, parent: 3, exe: root + '\\QQ\\versions\\fixture\\QQ.exe', started: 'd' },
], listeners: [{ port: 6100, pid: 4 }, ...(online ? [{ port: 3000, pid: 4 }] : [])] });
const ports = { configuredPort: 6099, apiPort: 3000 };
function fixture(options = {}) {
  const calls = [], runtime = options.runtime ?? snapshot(options.online);
  const account = { enabled: true, apiBase: 'http://127.0.0.1:3000', accessToken: 'fixture-onebot-secret' };
  const binding = { selfId: '12345', apiBase: account.apiBase };
  const webui = { port: 6099, token: 'fixture-webui-secret', enable2FA: false };
  const args = { account, binding, webui, apply: true, readRuntime: async () => structuredClone(runtime), fetchFn: async (url, request) => {
    const endpoint = new URL(url).pathname, body = JSON.parse(request.body);
    calls.push({ endpoint, body });
    assert.equal(request.redirect, 'error');
    let data;
    if (endpoint.startsWith('/api/QQLogin/')) assert.equal(request.headers.authorization, 'Bearer fixture-credential');
    if (endpoint === '/get_login_info') {
      assert.equal(request.headers.authorization, 'Bearer fixture-onebot-secret');
      if (options.authFailure) return { ok: false, status: 401 };
      data = { retcode: 0, data: { user_id: options.wrongIdentity ? 99999 : 12345 } };
    } else if (endpoint === '/get_status') data = { retcode: 0, data: { online: options.apiOnline !== false } };
    else if (endpoint === '/api/auth/login') {
      assert.equal(body.hash, createHash('sha256').update(webui.token + '.napcat').digest('hex'));
      data = { code: 0, data: { Credential: 'fixture-credential' } };
    } else if (endpoint.endsWith('/CheckLoginStatus')) data = { code: 0, data: options.status ?? { isLogin: false, coreReady: false, loginPhase: 'waiting_qrcode' } };
    else if (endpoint.endsWith('/GetQuickLoginList')) data = { code: 0, data: options.list ?? ['99999', '12345'] };
    else if (endpoint.endsWith('/SetQuickLogin')) {
      assert.deepEqual(body, { uin: '12345' });
      if (options.failSet) throw Error('fixture-secret-must-not-be-reported');
      data = { code: options.rejectSet ? 1 : 0 };
    } else throw Error('Unexpected request ' + endpoint);
    return { ok: true, json: async () => data };
  } };
  return { args, calls, run: () => recoverConfiguredQqLogin(args) };
}
const sets = f => f.calls.filter(c => c.endpoint.endsWith('/SetQuickLogin'));

test('resolves a uniquely owned offline WebUI and online API owner', () => {
  assert.equal(resolveManagedQqWebui(snapshot(), ports).port, 6100);
  assert.equal(resolveManagedQqWebui(snapshot(true), ports).apiAvailable, true);
  const dual = snapshot(true); dual.listeners.push({ port: 3000, pid: 4 });
  assert.equal(resolveManagedQqWebui(dual, ports).port, 6100);
});
test('foreign paths, API owners and absent birth information cannot authorize login', () => {
  for (const mutate of [s => { s.processes[1].exe = 'E:\\other\\NapCatWinBootMain.exe'; },
    s => { s.processes[0].exe = 'E:\\other\\NapCatQQ-Desktop.exe'; },
    s => { s.processes[3].exe = 'E:\\QQ.exe'; }, s => { s.listeners.push({ port: 3000, pid: 99 }); },
    s => { s.processes[3].started = ''; }]) {
    const s = snapshot(); mutate(s);
    assert.throws(() => resolveManagedQqWebui(s, ports));
  }
});
test('two offline process trees, WebUI ports or API owners are ambiguous', () => {
  for (const mutate of [s => { s.processes.push({ ...s.processes[1], pid: 5 }); },
    s => { s.listeners.push({ port: 6101, pid: 4 }); },
    s => { s.listeners.push({ port: 3000, pid: 3 }, { port: 3000, pid: 4 }); }]) {
    const s = snapshot(); mutate(s);
    assert.throws(() => resolveManagedQqWebui(s, ports), e => e.code === 'ambiguous-runtime');
  }
});
test('already online verifies identity and status without WebUI auth or mutation', async () => {
  const f = fixture({ online: true }); f.args.webui.enable2FA = true;
  const r = await f.run(); assert.equal(r.state, 'ready'); assert.equal(r.attempted, false);
  assert.deepEqual(f.calls.map(c => c.endpoint), ['/get_login_info', '/get_status']);
});
test('different online account and rejected OneBot auth block before WebUI login', async () => {
  for (const option of [{ wrongIdentity: true }, { authFailure: true }]) {
    const f = fixture({ online: true, ...option });
    assert.equal((await f.run()).state, 'blocked'); assert.equal(f.calls.length, 1);
  }
});
test('identity alone is not online readiness', async () => {
  const f = fixture({ online: true, apiOnline: false, status: { isLogin: true, coreReady: false } });
  assert.equal((await f.run()).state, 'pending'); assert.equal(sets(f).length, 0);
});
test('only cached configured identity is requested exactly once', async () => {
  for (const list of [['99999', '12345'], [12345], [{ uin: '12345', nickname: 'private' }]]) {
    const f = fixture({ list }); const r = await f.run();
    assert.equal(r.state, 'requested'); assert.equal(r.attempted, true); assert.equal(r.retryable, false);
    assert.equal(sets(f).length, 1); assert.equal(r.settingsChanged, false); assert.equal(r.sendsMessages, false);
    assert.equal(/private|secret|credential|12345/u.test(JSON.stringify(r)), false);
  }
});
test('check mode diagnoses cached login without requesting it', async () => {
  const f = fixture(); f.args.apply = false;
  assert.equal((await f.run()).state, 'recoverable'); assert.equal(sets(f).length, 0);
});
test('missing cache and 2FA request manual confirmation without switching account', async () => {
  const f = fixture({ list: ['99999'] });
  assert.equal((await f.run()).reason, 'configured-account-not-cached'); assert.equal(sets(f).length, 0);
  const twoFA = fixture(); twoFA.args.webui.enable2FA = true;
  assert.equal((await twoFA.run()).state, 'manual'); assert.equal(twoFA.calls.length, 0);
});
test('initializing and unrecognized status never authorize another login', async () => {
  for (const status of [{ isLogin: false, coreReady: false, loginPhase: 'initializing' }, {},
    { isLogin: false, coreReady: true, loginPhase: 'waiting_qrcode' }]) {
    const f = fixture({ status }); const r = await f.run();
    assert.equal(r.state, 'pending'); assert.equal(r.retryable, true); assert.equal(sets(f).length, 0);
  }
});
test('login rejection and unconfirmed result record attempt and forbid automatic repetition', async () => {
  for (const opt of [{ failSet: true }, { rejectSet: true }]) {
    const f = fixture(opt); const r = await f.run();
    assert.equal(r.attempted, true); assert.equal(r.retryable, false); assert.equal(sets(f).length, 1);
    assert.equal(JSON.stringify(r).includes('fixture-secret'), false);
  }
});
test('remote URLs, changed binding and invalid accounts make no network calls', async () => {
  for (const mutate of [a => { a.account.apiBase = 'http://example.com:3000'; },
    a => { a.account.apiBase = 'http://user:password@127.0.0.1:3000'; },
    a => { a.account.apiBase += '/unsafe'; }, a => { a.binding.apiBase += '/'; },
    a => { a.binding.selfId = 'invalid'; }, a => { a.account.enabled = false; }]) {
    const f = fixture(); mutate(f.args);
    assert.equal((await f.run()).state, 'blocked'); assert.equal(f.calls.length, 0);
  }
});
test('runtime lease changed before auth or before quick login prevents mutation', async () => {
  for (const changeAt of [2, 3]) {
    const f = fixture(); let reads = 0;
    f.args.readRuntime = async () => { const s = snapshot(); if (++reads >= changeAt) s.processes[3].started = 'new-birth'; return s; };
    assert.equal((await f.run()).reason, 'runtime-changed'); assert.equal(sets(f).length, 0);
    if (changeAt === 2) assert.equal(f.calls.length, 0);
  }
});
test('state changes during cache lookup prevent quick login', async () => {
  const f = fixture(); const original = f.args.fetchFn; let checks = 0;
  f.args.fetchFn = async (url, options) => {
    if (url.endsWith('/CheckLoginStatus') && ++checks === 2)
      return { ok: true, json: async () => ({ code: 0, data: { isLogin: true, coreReady: false } }) };
    return original(url, options);
  };
  assert.equal((await f.run()).reason, 'login-state-changed'); assert.equal(sets(f).length, 0);
});
test('timeout before login cannot leave a delayed background mutation', async () => {
  const f = fixture(); f.args.timeoutMs = 10;
  f.args.readRuntime = async () => { await new Promise(r => setTimeout(r, 35)); return snapshot(); };
  const r = await f.run(); assert.equal(r.attempted, false);
  await new Promise(r => setTimeout(r, 60)); assert.equal(f.calls.length, 0);
});
test('timeout after login request is an unconfirmed attempt, never a retry authorization', async () => {
  const f = fixture(); const original = f.args.fetchFn; f.args.timeoutMs = 15;
  f.args.fetchFn = async (url, request) => {
    const response = await original(url, request);
    if (url.endsWith('/SetQuickLogin')) await new Promise(r => setTimeout(r, 40));
    return response;
  };
  const r = await f.run(); assert.equal(r.reason, 'login-result-unconfirmed');
  assert.equal(r.attempted, true); assert.equal(r.retryable, false); assert.equal(sets(f).length, 1);
});
