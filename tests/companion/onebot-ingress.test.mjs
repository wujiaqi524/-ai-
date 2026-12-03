import { createTurnTiming } from '../../companion/app/turn-budget.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import { createOnebotIngress } from '../../companion/app/onebot-ingress.mjs';
import { resolvePrincipal, permits } from '../../companion/app/access-policy.mjs';
const now = 1800000000000, secret = 'fixture-only-'.repeat(5);
const account = { id: 'bot-a', enabled: true, apiBase: 'http://fixture.invalid' };
const body = { post_type: 'message', message_type: 'private', self_id: 999999, user_id: 111111, time: now / 1000, message_id: 123, message: '/add 333333' };
const bindings = { schemaVersion: 1, accounts: { 'bot-a': { selfId: '999999', apiBase: account.apiBase, secret } } };
const ingress = createOnebotIngress({ loadBindings: () => bindings, now: () => now });
function request(override = {}) {
  const raw = JSON.stringify(body), signature = 'sha1=' + createHmac('sha1', secret).update(raw).digest('hex');
  return { accounts: [account], accountId: 'bot-a', body, headers: { 'x-signature': signature, 'x-self-id': '999999' }, raw, ...override };
}
test('valid NapCat HMAC binds exactly one enabled bot identity and raw body', () => {
  assert.equal(ingress.authenticate(request()), account);
  assert.equal(ingress.authenticate(request({ accountId: '' })), account);
});
test('unsigned or modified owner claims, wrong signatures, headers and missing raw data are denied', () => {
  for (const changes of [{ headers: {} }, { raw: request().raw + ' ' }, { raw: undefined },
    { headers: { 'x-signature': 'sha1=' + 'a'.repeat(40) } },
    { headers: { ...request().headers, 'x-self-id': '888888' } },
    { accountId: 'nonexistent' }, { accounts: [{ ...account, enabled: false }] },
    { accounts: [{ ...account, apiBase: 'http://different.invalid' }] },
    { body: { ...body, self_id: 888888 } }, { body: { ...body, time: body.time - 301 } }]) assert.equal(ingress.authenticate(request(changes)), null);
});
test('ambiguous routes, corrupt bindings and a too-short secret fail closed', () => {
  const second = { ...account, id: 'bot-b' };
  const cfg = { ...bindings, accounts: { ...bindings.accounts, 'bot-b': bindings.accounts['bot-a'] } };
  const ambiguous = createOnebotIngress({ loadBindings: () => cfg, now: () => now });
  assert.equal(ambiguous.authenticate(request({ accounts: [account, second], accountId: '' })), null);
  assert.equal(createOnebotIngress({ loadBindings: () => { throw Error('corrupt'); } }).authenticate(request()), null);
  assert.equal(createOnebotIngress({ loadBindings: () => ({ schemaVersion: 1, accounts: { 'bot-a': { ...bindings.accounts['bot-a'], secret: 'short' } } }), now: () => now }).authenticate(request()), null);
});
test('actual maintained handler rejects forged owner before registry lookup, history, dedup or model work', async () => {
  const source = fs.readFileSync(new URL('../../companion/patches/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('    function qqHandle('), end = source.indexOf('    function ensureQqProbe()', start);
  let reads = 0;
  const context = vm.createContext({ createTurnTiming, onebotIngress: ingress, qqAccounts: [account], console: { log: () => {} },
    userRegistry: { readForAccess: () => { reads++; throw Error('must not read'); } }, parseOnebotEvent: () => { throw Error('must not parse unauthenticated'); } });
  vm.runInContext(source.slice(start, end), context);
  await context.qqHandle('bot-a', body, { headers: {} }, request().raw);
  assert.equal(reads, 0);
});
test('actual maintained handler passes signed actor and bot to management and sends only the confirmed command result', async () => {
  const source = fs.readFileSync(new URL('../../companion/patches/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('    function qqHandle('), end = source.indexOf('    function ensureQqProbe()', start);
  let called = 0, sent = 0;
  const context = vm.createContext({ createTurnTiming, onebotIngress: ingress, qqAccounts: [account], console: { log: () => {} },
    userRegistry: { readForAccess: () => ({ owner: '111111', roles: {} }), command: actor => {
      assert.equal(actor.authenticated, true); assert.equal(actor.accountId, 'bot-a'); assert.equal(actor.userId, '111111'); called++;
      return { ok: false, text: 'fixture save failed' };
    } }, resolvePrincipal, permits, wxSeen: () => true,
    parseOnebotEvent: () => ({ text: '/add 333333', userId: 111111, messageType: 'private', messageId: 123 }),
    sendQqPrivate: async (_fetch, cfg, uid, text) => { assert.equal(cfg.id, 'bot-a'); assert.equal(uid, 111111); assert.equal(text, 'fixture save failed'); sent++; return { ok: true }; } });
  vm.runInContext(source.slice(start, end), context);
  await context.qqHandle('bot-a', body, { headers: request().headers }, request().raw);
  assert.equal(called, 1); assert.equal(sent, 1);
});
