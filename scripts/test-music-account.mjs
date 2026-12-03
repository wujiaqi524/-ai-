import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseQqMusicCookies, readQqMusicAccount, qqMusicAccountStatus } from '../companion/app/music-account.mjs';
import { createMusicSource } from '../companion/app/music-source.mjs';

const cookies = [
  { name: 'uin', value: 'o00012345', domain: '.qq.com', expires: -1 },
  { name: 'qqmusic_key', value: 'private-fixture-key', domain: '.y.qq.com', expires: -1 },
];

test('uses only unexpired allowlisted official-domain login cookies', () => {
  const account = parseQqMusicCookies([...cookies, { name: 'unrelated', value: 'discard', domain: '.qq.com' }]);
  assert.equal(account.uin, '12345');
  assert.equal(account.key, 'private-fixture-key');
  assert.ok(!account.cookie.includes('discard'));
  assert.equal(parseQqMusicCookies(cookies.map(row => ({ ...row, domain: 'invalid.example' }))), null);
  assert.equal(parseQqMusicCookies(cookies.map(row => ({ ...row, expires: 1 }))), null);
  assert.equal(parseQqMusicCookies([{ ...cookies[0] }, { ...cookies[1], value: 'bad\r\nheader' }]), null);
});

test('missing or malformed local accounts fail closed and status never exposes secrets', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'music-account-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'account.json');
  assert.equal(readQqMusicAccount(file), null);
  await writeFile(file, 'broken');
  assert.equal(readQqMusicAccount(file), null);
  await writeFile(file, JSON.stringify({ cookies }));
  const status = qqMusicAccountStatus(file);
  assert.equal(status.localLoginConfigured, true);
  assert.equal(status.platformEntitlementVerified, false);
  assert.ok(!JSON.stringify(status).includes('private-fixture-key'));
  assert.ok(!JSON.stringify(status).includes('12345'));
});

test('supplied account is used in playback resolution and is not emitted in summary', async () => {
  let calls = 0;
  const client = createMusicSource({ auth: parseQqMusicCookies(cookies), fetchFn: async (url, options) => {
    calls++;
    assert.equal(new URL(url).hostname, 'u.y.qq.com');
    assert.ok(options.headers.Cookie.includes('private-fixture-key'));
    const body = JSON.parse(options.body);
    assert.equal(body.comm.authst, 'private-fixture-key');
    assert.equal(body.req_0.param.uin, '12345');
    assert.equal(body.req_0.param.loginflag, 1);
    return { ok: true, text: async () => JSON.stringify({ req_0: { data: { midurlinfo: [{ purl: 'file.m4a' }] } } }) };
  } });
  const source = await client.resolve({ id: 'fixture' });
  assert.equal(source.accountUsed, true);
  assert.equal(calls, 1);
});
