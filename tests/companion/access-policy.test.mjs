import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePrincipal, platformUserId, permits, maySetRole } from '../../companion/app/access-policy.mjs';
const users = { owner: '111111', roles: { '111111': 'blocked', '222222': 'admin', '333333': 'user', '444444': 'made-up', '555555': 'owner' },
  adminScopes: { '222222': ['bot-a'] }, memberScopes: { '222222': ['bot-a'], '333333': ['bot-a'] } };
const person = (id, accountId = 'bot-a') => resolvePrincipal(users, id, { accountId });
test('IDs reject coercion, partial numbers, whitespace, leading zero and unsafe integers', () => {
  for (const id of ['abc333333', '333333x', ' 333333', '0333333', '', 1.5, {}, 9999999999999999]) assert.equal(platformUserId(id), null);
  assert.equal(platformUserId(333333), '333333');
});
test('owner comes from an anchor, ignores duplicate role, and cannot be assigned through roles', () => {
  assert.equal(person('111111').role, 'owner');
  assert.equal(person('555555').role, 'blocked');
  assert.equal(resolvePrincipal({ ...users, owner: '333333' }, '333333', { ownerId: '111111' }).owner, false);
});
test('unknown roles deny; permissive defaults and nicknames cannot grant membership', () => {
  assert.equal(person('444444').role, 'blocked');
  assert.equal(permits(users, person('444444'), 'chat'), false);
  for (const defaultRole of ['admin', 'user', 'owner', 'anything']) {
    const cfg = { ...users, defaultRole, nicks: { '666666': 'owner' } };
    assert.equal(resolvePrincipal(cfg, '666666').role, 'guest');
  }
  assert.equal(resolvePrincipal({ owner: '111111', roles: { '666666': 'none' } }, '666666').role, 'guest');
});
test('ordinary capabilities, optional generation and effective gates use intersection', () => {
  const p = person('333333');
  for (const capability of ['chat', 'vision', 'asr', 'tts', 'gallery', 'memory', 'tasks']) assert.equal(permits(users, p, capability), true);
  assert.equal(permits(users, p, 'generate'), false);
  assert.equal(permits({ ...users, grants: { '333333': { generate: true } } }, p, 'generate'), true);
  for (const gate of ['available', 'quota', 'task']) assert.equal(permits(users, person('111111'), 'chat', { [gate]: false }), false);
  for (const capability of ['global', 'publish', 'members', 'friends']) assert.equal(permits(users, p, capability), false);
  assert.equal(permits(users, p, 'invented-capability'), false);
});
test('delegation requires the bot scope; peers, self, owner and shared assignments are protected', () => {
  assert.equal(permits(users, person('222222'), 'members'), true);
  assert.equal(permits(users, person('222222', 'bot-b'), 'members'), false);
  assert.equal(permits(users, person('333333', 'bot-b'), 'chat'), false);
  assert.equal(maySetRole(users, person('222222'), '333333', 'blocked'), true);
  for (const [id, role] of [['111111','user'], ['222222','user'], ['333333','admin'], ['666666','owner']]) assert.equal(maySetRole(users, person('222222'), id, role), false);
  assert.equal(maySetRole({ ...users, memberScopes: { ...users.memberScopes, '333333': ['bot-a', 'bot-b'] } }, person('222222'), '333333', 'blocked'), false);
  assert.equal(maySetRole(users, person('111111'), '333333', 'admin'), true);
});
