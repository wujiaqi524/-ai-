import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { inspectReceptionStatus } from '../../companion/app/reception-status.mjs';
import { createOnebotIngress } from '../../companion/app/onebot-ingress.mjs';

const account = { id: 'fixture-bot', enabled: true, apiBase: 'http://127.0.0.1:3000' };
const secret = 'fixture-secret'.repeat(4), selfId = '123456';
const bindings = { schemaVersion: 1, accounts: { [account.id]: { selfId, apiBase: account.apiBase, secret } } };
const client = { enable: true, url: `http://127.0.0.1:9527/self/api/qq/onebot/${account.id}`, token: secret };
const fixture = (clients = [client], ingress) => inspectReceptionStatus({ accounts: [account], ingress,
  readBindings: () => bindings, readConfig: () => ({ network: { httpClients: clients } }) });
const now = 1800000000000;
function signed(body) {
  const raw = JSON.stringify({ self_id: Number(selfId), time: now / 1000, ...body });
  return { accounts: [account], accountId: account.id, raw, body: JSON.parse(raw),
    headers: { 'x-signature': 'sha1=' + createHmac('sha1', secret).update(raw).digest('hex') } };
}

test('persisted configuration consistency never claims a real message or live config reload', () => {
  const r = fixture();
  assert.equal(r.state, 'ready'); assert.equal(r.eventDeliveryVerified, false);
  assert.equal(r.accounts[0].runtimeConfigVerified, false);
  for (const privateValue of [account.id, account.apiBase, selfId, secret, client.url]) assert(!JSON.stringify(r).includes(privateValue));
});
test('missing signature, wrong address, duplicate and disabled callbacks are distinct', () => {
  for (const [clients, reason] of [
    [[{ ...client, token: '' }], 'callback-signature-mismatch'],
    [[{ ...client, url: client.url + '?ignored=1' }], 'callback-address-mismatch'],
    [[{ ...client, url: client.url.replace('9527', '3081') }], 'callback-address-mismatch'],
    [[client, client], 'callback-ambiguous'], [[{ ...client, enable: false }], 'callback-disabled'],
  ]) { const r = fixture(clients); assert.notEqual(r.state, 'ready'); assert.equal(r.accounts[0].reason, reason); }
});
test('unreadable configuration and unbound identity fail visibly without throwing', () => {
  for (const options of [{ readConfig: () => { throw Error('private-path'); } }, { readBindings: () => ({}) }]) {
    const r = inspectReceptionStatus({ accounts: [account], readBindings: () => bindings, ...options });
    assert.notEqual(r.state, 'ready'); assert(!JSON.stringify(r).includes('private-path'));
  }
});
test('signed probe is counted as a meta event, never as a platform message', () => {
  const ingress = createOnebotIngress({ loadBindings: () => bindings, now: () => now });
  ingress.authenticate(signed({ post_type: 'meta_event', meta_event_type: 'heartbeat' }));
  const r = fixture([client], ingress.status());
  assert.equal(r.observedMetaEvents, 1); assert.equal(r.observedMessages, 0); assert.equal(r.eventDeliveryVerified, false);
});
test('only authenticated platform messages are observed, rejection reasons contain no body data', () => {
  const ingress = createOnebotIngress({ loadBindings: () => bindings, now: () => now });
  const request = signed({ post_type: 'message', message_type: 'private', user_id: 234567, message: 'PRIVATE_TEXT' });
  ingress.authenticate({ ...request, headers: {} });
  assert.equal(ingress.status().messageEvents, 0);
  ingress.authenticate(request);
  const r = fixture([client], ingress.status());
  assert.equal(r.observedMessages, 1); assert.equal(r.eventDeliveryVerified, true);
  assert.equal(r.rejectedEvents, 1); assert.equal(r.lastRejectedReason, 'signature-missing-or-invalid');
  assert(!JSON.stringify(r).includes('PRIVATE_TEXT')); assert(!JSON.stringify(r).includes('234567'));
});
test('another bot cannot borrow message observations', () => {
  const r = fixture([client], { accounts: { other: { messageEvents: 9 } } });
  assert.equal(r.observedMessages, 0); assert.equal(r.eventDeliveryVerified, false);
});
