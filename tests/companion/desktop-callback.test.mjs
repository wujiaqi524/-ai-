import test from 'node:test';
import assert from 'node:assert/strict';
import { planDesktopCallback } from '../../companion/app/desktop-callback.mjs';
const bindings = { schemaVersion: 1, accounts: { bot: { selfId: '12345', secret: 'a'.repeat(64) } } };
const fixture = () => ({ futureField: { preserved: true }, bots: [{ bot: { QQID: 12345 }, connect: { httpClients: [
  { enable: true, url: 'http://127.0.0.1:9527/self/api/qq/onebot/bot', token: '', future: 7 },
] } }] });
test('changes only the bound callback token and is idempotent', () => {
  const before = fixture(), result = planDesktopCallback(before, bindings);
  const expected = fixture(); expected.bots[0].connect.httpClients[0].token = 'a'.repeat(64);
  assert.deepEqual(result.config, expected);
  assert.equal(before.bots[0].connect.httpClients[0].token, '');
  assert.equal(result.edits.length, 1);
  assert.equal(planDesktopCallback(result.config, bindings).edits.length, 0);
});
test('wrong identity, duplicate callbacks and remote URLs are refused', () => {
  const wrong = fixture(); wrong.bots[0].bot.QQID = 99999;
  assert.throws(() => planDesktopCallback(wrong, bindings), /identity/u);
  const duplicate = fixture(); duplicate.bots[0].connect.httpClients.push(duplicate.bots[0].connect.httpClients[0]);
  assert.throws(() => planDesktopCallback(duplicate, bindings), /ambiguous/u);
  const remote = fixture(); remote.bots[0].connect.httpClients[0].url = 'https://example.com:9527/self/api/qq/onebot/bot';
  assert.throws(() => planDesktopCallback(remote, bindings), /missing/u);
});
