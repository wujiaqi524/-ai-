import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUserRegistry, migrationPreview } from '../../companion/app/user-registry.mjs';
import { resolvePrincipal, permits } from '../../companion/app/access-policy.mjs';
const legacy = { owner: '111111', defaultRole: 'none', roles: { '111111': 'admin', '222222': 'admin', '333333': 'user', '444444': 'none', '555555': 'weird' },
  agents: { '333333': 'private-agent' }, nicks: { '333333': 'fixture' }, note: 'retain' };
function fixture(t, { io, users = migrationPreview(legacy, { accountIds: ['bot-a'] }).users } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nimuq-registry-'));
  const real = fs.realpathSync(root), parent = fs.realpathSync(os.tmpdir());
  t.after(() => { assert.equal(fs.realpathSync(root), real); assert.equal(path.dirname(real), parent); assert.ok(path.basename(real).startsWith('nimuq-registry-')); fs.rmSync(real, { recursive: true }); });
  const file = path.join(root, 'users.json'), ownerFile = path.join(root, 'owner.json');
  fs.writeFileSync(file, JSON.stringify(users)); fs.writeFileSync(ownerFile, JSON.stringify({ schemaVersion: 1, owner: '111111' }));
  const registry = createUserRegistry({ file, ownerFile, io });
  return { registry, file, ownerFile, command: (text, userId = '111111', accountId = 'bot-a', authenticated = true) => registry.command({ text, userId, accountId, authenticated }) };
}
test('migration previews without mutation and preserves legitimate members, maps and explicit old media grants', () => {
  const before = JSON.stringify(legacy), { users, summary } = migrationPreview(legacy, { accountIds: ['bot-a'] });
  assert.equal(JSON.stringify(legacy), before); assert.equal(users.defaultRole, 'guest');
  assert.deepEqual(users.agents, legacy.agents); assert.deepEqual(users.nicks, legacy.nicks); assert.equal(users.note, legacy.note);
  assert.equal(users.roles['111111'], undefined); assert.equal(users.roles['333333'], 'user'); assert.equal(users.roles['444444'], 'guest'); assert.equal(users.roles['555555'], 'blocked');
  assert.equal(permits(users, resolvePrincipal(users, '333333', { accountId: 'bot-a' }), 'generate'), true);
  assert.equal(summary.ownerPreserved, true);
});
test('owner can create admin; a new user has no generation grant; reads confirm revisions', t => {
  const f = fixture(t);
  assert.equal(f.command('/add 666666').ok, true);
  let users = f.registry.read(); assert.equal(users.revision, 2); assert.equal(users.roles['666666'], 'user');
  assert.equal(permits(users, resolvePrincipal(users, '666666', { accountId: 'bot-a' }), 'generate'), false);
  assert.equal(f.command('/role 666666 admin').ok, true);
  users = f.registry.read(); assert.deepEqual(users.adminScopes['666666'], ['bot-a']); assert.equal(users.revision, 3);
});
test('admin delegates low roles only; cannot create peers, self-promote or act outside bot scope', t => {
  const f = fixture(t);
  assert.equal(f.command('/add 666666', '222222').ok, true);
  assert.equal(f.command('/role 333333 blocked', '222222').ok, true);
  for (const [text, id, account] of [['/role 333333 admin','222222','bot-a'], ['/del 111111','222222','bot-a'], ['/role 222222 user','222222','bot-a'], ['/add 777777','222222','bot-b'], ['/add 777777','333333','bot-a']]) assert.equal(f.command(text,id,account).ok, false);
});
test('invalid targets, role names, arity and unauthenticated owner never mutate', t => {
  const f = fixture(t), initial = fs.readFileSync(f.file, 'utf8');
  for (const command of ['/add abc666666', '/add 666666x', '/add 0666666', '/add 666666 extra', '/role 666666 owner', '/role 666666 invented', '/role 666666', '/who extra']) assert.equal(f.command(command).ok, false, command);
  assert.equal(f.command('/add 666666', '111111', 'bot-a', false).ok, false);
  assert.equal(fs.readFileSync(f.file, 'utf8'), initial);
});
test('revocation writes an explicit guest, removes stale grants, and cannot reopen via permissive defaults', t => {
  const f = fixture(t); assert.equal(f.command('/del 333333').ok, true);
  const users = f.registry.read(); assert.equal(users.roles['333333'], 'guest'); assert.equal(users.grants['333333'], undefined);
  assert.equal(permits({ ...users, defaultRole: 'admin' }, resolvePrincipal(users, '333333'), 'chat'), false);
});
test('disk failure returns failure without claiming success or changing the existing registry', t => {
  let fail = false;
  const io = { ...fs, renameSync: (...args) => { if (fail) throw Object.assign(Error('disk'), { code: 'ENOSPC' }); return fs.renameSync(...args); } };
  const f = fixture(t, { io }); const before = fs.readFileSync(f.file, 'utf8'); fail = true;
  const result = f.command('/add 666666'); assert.equal(result.ok, false); assert.equal(result.code, 'registry-write-failed');
  assert.equal(fs.readFileSync(f.file, 'utf8'), before); assert.equal(fs.existsSync(f.file + '.lock'), false);
  assert.equal(fs.readdirSync(path.dirname(f.file)).some(name => name.endsWith('.tmp')), false);
});
test('readback uncertainty never reports success or rolls back an already committed revocation', t => {
  let renamed = false;
  const io = { ...fs, renameSync: (...args) => { fs.renameSync(...args); renamed = true; },
    readFileSync: (...args) => { if (renamed && String(args[0]).endsWith('users.json')) throw Error('readback failed'); return fs.readFileSync(...args); } };
  const f = fixture(t, { io }); assert.equal(f.command('/del 333333').ok, false);
  assert.equal(JSON.parse(fs.readFileSync(f.file, 'utf8')).roles['333333'], 'guest');
});
test('stale revision, concurrent lock and external modification cannot overwrite newer permission changes', t => {
  const f = fixture(t), other = createUserRegistry({ file: f.file, ownerFile: f.ownerFile });
  f.registry.transact(current => {
    assert.throws(() => other.transact(() => {}), { code: 'registry-busy' }); current.roles['333333'] = 'blocked';
  }, { expectedRevision: 1 });
  assert.throws(() => other.transact(current => { current.roles['333333'] = 'user'; }, { expectedRevision: 1 }), { code: 'registry-conflict' });
  assert.throws(() => f.registry.transact(() => { fs.appendFileSync(f.file, '\n'); }), { code: 'registry-conflict' });
  assert.equal(f.registry.read().roles['333333'], 'blocked');
});
test('metadata transaction uses the latest roles and never restores revocations', t => {
  const f = fixture(t); f.command('/del 333333');
  f.registry.transact(current => { current.agents['777777'] = 'new-private-agent'; });
  assert.equal(f.registry.read().roles['333333'], 'guest'); assert.equal(f.registry.read().agents['777777'], 'new-private-agent');
});
test('corruption closes ordinary permissions while retaining anchored owner recovery; role changes fail', t => {
  const f = fixture(t); fs.writeFileSync(f.file, '{broken');
  const recovery = f.registry.readForAccess(); assert.equal(recovery.unavailable, true);
  assert.equal(resolvePrincipal(recovery, '111111').role, 'owner'); assert.equal(permits(recovery, resolvePrincipal(recovery, '333333'), 'chat'), false);
  assert.equal(f.command('/add 666666').ok, false);
  fs.writeFileSync(f.ownerFile, '{broken'); assert.equal(resolvePrincipal(f.registry.readForAccess(), '111111').owner, false);
});
test('changing registry owner or storing owner in a role cannot replace the anchor', t => {
  const f = fixture(t); assert.throws(() => f.registry.transact(users => { users.owner = '333333'; }), { code: 'owner-immutable' });
  const users = JSON.parse(fs.readFileSync(f.file, 'utf8')); users.owner = '333333'; fs.writeFileSync(f.file, JSON.stringify(users));
  assert.equal(f.registry.readForAccess().owner, '111111'); assert.equal(f.registry.readForAccess().unavailable, true);
});
