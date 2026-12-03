import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { canonicalRole, platformUserId, resolvePrincipal, permits, maySetRole, accessFingerprint, createAccessLease } from './access-policy.mjs';

const APP = path.dirname(fileURLToPath(import.meta.url));
const fault = code => Object.assign(Error(code), { code });
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const digest = data => createHash('sha256').update(data).digest('hex');
export function atomicRegistryWrite(file, data, io = fs) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  let fd, owned = false;
  try {
    fd = io.openSync(temporary, 'wx', 0o600); owned = true;
    io.writeFileSync(fd, data, 'utf8'); io.fsyncSync(fd); io.closeSync(fd); fd = undefined;
    io.renameSync(temporary, file);
  } finally {
    if (fd !== undefined) try { io.closeSync(fd); } catch {}
    if (owned) try { io.unlinkSync(temporary); } catch {}
  }
}
export function migrationPreview(legacy, { accountIds = [] } = {}) {
  if (!object(legacy) || !platformUserId(legacy.owner) || !object(legacy.roles)) throw fault('registry-invalid');
  const users = structuredClone(legacy);
  const counts = { admin: 0, user: 0, guest: 0, blocked: 0, ownerDuplicate: 0, invalidIds: 0 };
  users.schemaVersion = 1; users.revision = 1; users.defaultRole = 'guest';
  users.roles = {}; users.grants = {}; users.adminScopes = {}; users.memberScopes = {};
  for (const [id, value] of Object.entries(legacy.roles)) {
    if (!platformUserId(id)) { counts.invalidIds++; continue; }
    if (id === String(legacy.owner)) { counts.ownerDuplicate++; continue; }
    const role = value === 'owner' ? 'blocked' : canonicalRole(value);
    users.roles[id] = role; counts[role]++;
    if (['admin', 'user'].includes(role)) users.memberScopes[id] = [...new Set(accountIds)];
    // Existing media rights are explicit migration grants. New users start with generation off.
    if (['admin', 'user'].includes(role)) users.grants[id] = { generate: true, source: 'legacy-media-migration' };
    if (role === 'admin') users.adminScopes[id] = [...new Set(accountIds)];
  }
  return { users, summary: { counts, defaultRole: 'guest', ownerPreserved: true,
    agentBindingsPreserved: JSON.stringify(users.agents) === JSON.stringify(legacy.agents),
    nickBindingsPreserved: JSON.stringify(users.nicks) === JSON.stringify(legacy.nicks),
    delegatedAccounts: accountIds.length } };
}
export function createUserRegistry({ file = path.join(APP, 'users.json'), ownerFile = path.join(APP, 'users-owner.json'), io = fs } = {}) {
  function trustedOwner() {
    try {
      const anchor = JSON.parse(io.readFileSync(ownerFile, 'utf8'));
      if (anchor.schemaVersion !== 1 || !platformUserId(anchor.owner)) throw fault('owner-anchor-invalid');
      return String(anchor.owner);
    } catch { throw fault('owner-anchor-unavailable'); }
  }
  function read() {
    try {
      const owner = trustedOwner(), users = JSON.parse(io.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
      if (!object(users) || !object(users.roles) || ![undefined, 1].includes(users.schemaVersion)
        || (users.schemaVersion === 1 && (!Number.isSafeInteger(users.revision) || users.revision < 1))
        || String(users.owner) !== owner) throw fault('registry-invalid');
      for (const key of ['agents', 'nicks', 'grants', 'adminScopes', 'memberScopes', 'accessEpochs']) if (users[key] != null && !object(users[key])) throw fault('registry-invalid');
      if (users.accessEpochs && Object.entries(users.accessEpochs).some(([id, value]) => !platformUserId(id) || !Number.isSafeInteger(value) || value < 0)) throw fault('registry-invalid');
      for (const key of ['adminScopes', 'memberScopes']) if (users[key] && Object.values(users[key]).some(scope => !Array.isArray(scope) || scope.some(id => typeof id !== 'string'))) throw fault('registry-invalid');
      return { ...users, owner, revision: users.revision ?? 0 };
    } catch (error) { throw fault(error.code === 'owner-anchor-unavailable' ? error.code : 'registry-unavailable'); }
  }
  function readForAccess() {
    try { return read(); } catch {
      let owner = ''; try { owner = trustedOwner(); } catch {}
      // Anchored owner can receive command repair notices; mutations require an intact registry.
      return { owner, roles: {}, defaultRole: 'blocked', revision: -1, unavailable: true };
    }
  }
  function transact(change, { expectedRevision } = {}) {
    let lock, locked = false;
    try {
      try { lock = io.openSync(file + '.lock', 'wx', 0o600); locked = true; }
      catch { throw fault('registry-busy'); }
      const original = io.readFileSync(file, 'utf8'), users = read();
      if (users.schemaVersion !== 1) throw fault('registry-needs-migration');
      if (expectedRevision != null && users.revision !== expectedRevision) throw fault('registry-conflict');
      const next = structuredClone(users);
      change(next);
      if (String(next.owner) !== trustedOwner()) throw fault('owner-immutable');
      // Epochs are derived by the writer, never supplied by a role command.
      next.accessEpochs = { ...(users.accessEpochs ?? {}) };
      const people = new Set([users.owner, ...Object.keys(users.roles), ...Object.keys(next.roles),
        ...Object.keys(users.memberScopes ?? {}), ...Object.keys(next.memberScopes ?? {}),
        ...Object.keys(users.grants ?? {}), ...Object.keys(next.grants ?? {})]);
      for (const id of people) if (accessFingerprint(users, id) !== accessFingerprint(next, id)) {
        const epoch = (users.accessEpochs?.[id] ?? 0) + 1;
        if (!Number.isSafeInteger(epoch)) throw fault('registry-invalid');
        next.accessEpochs[id] = epoch;
      }
      next.schemaVersion = 1; next.revision = users.revision + 1; next.defaultRole = 'guest';
      if (digest(io.readFileSync(file, 'utf8')) !== digest(original)) throw fault('registry-conflict');
      atomicRegistryWrite(file, JSON.stringify(next, null, 2) + '\n', io);
      if (JSON.stringify(read()) !== JSON.stringify(next)) throw fault('registry-write-unconfirmed');
      return next;
    } catch (error) {
      throw fault(error?.code?.startsWith('registry-') || error?.code === 'owner-immutable' || error?.code === 'permission-denied'
        ? error.code : 'registry-write-failed');
    } finally {
      if (lock !== undefined) try { io.closeSync(lock); } catch {}
      if (locked) try { io.unlinkSync(file + '.lock'); } catch {}
    }
  }
  function command({ userId, accountId, authenticated, text }) {
    const parts = String(text).trim().split(/\s+/u), cmd = parts[0].toLowerCase();
    if (!['/add', '/del', '/role', '/who'].includes(cmd)) return null;
    const denied = { handled: true, ok: false, code: 'permission-denied', text: '没有执行这条管理命令的权限。' };
    if (authenticated !== true || !accountId) return denied;
    try {
      const users = read(), actor = resolvePrincipal(users, userId, { accountId });
      if (!permits(users, actor, 'members')) return denied;
      if (cmd === '/who') {
        if (parts.length !== 1) throw fault('command-invalid');
        return { handled: true, ok: true, text: Object.entries(users.roles).filter(([id, role]) => actor.owner || (role !== 'admin' && (users.memberScopes?.[id] ?? []).includes(accountId)))
          .map(([id, role]) => `${id} = ${canonicalRole(role)}`).join('\n') || '（还没有配置其他人）' };
      }
      const targetId = platformUserId(parts[1]), role = cmd === '/add' ? 'user' : cmd === '/del' ? 'guest' : parts[2] === 'none' ? 'guest' : parts[2];
      if (!targetId || parts.length !== (cmd === '/role' ? 3 : 2) || !['admin', 'user', 'guest', 'blocked'].includes(role)) throw fault('command-invalid');
      if (!maySetRole(users, actor, targetId, role)) return denied;
      const next = transact(current => {
        const latestActor = resolvePrincipal(current, userId, { accountId });
        if (!maySetRole(current, latestActor, targetId, role)) throw fault('permission-denied');
        current.roles[targetId] = role;
        current.memberScopes ??= {};
        if (!['admin', 'user'].includes(role)) delete current.memberScopes[targetId];
        else if (!current.memberScopes[targetId]?.length) current.memberScopes[targetId] = [accountId];
        // Role changes never retain stale grants or delegation from a former role.
        if (current.roles[targetId] !== users.roles[targetId] || ['guest', 'blocked'].includes(role)) {
          if (current.grants) delete current.grants[targetId];
          if (current.adminScopes) delete current.adminScopes[targetId];
          if (role === 'admin') { current.adminScopes ??= {}; current.adminScopes[targetId] = [accountId]; }
        }
      }, { expectedRevision: users.revision });
      return { handled: true, ok: true, revision: next.revision, text: `已设置 ${targetId} 为 ${role}（配置版本 ${next.revision}）。` };
    } catch (error) {
      const invalid = error.code === 'command-invalid';
      return { handled: true, ok: false, code: error.code ?? 'registry-write-failed', text: invalid
        ? '格式：/add QQ；/del QQ；/role QQ admin|user|guest|blocked；/who。QQ 号必须是完整数字，owner 不能用命令授予。'
        : '权限配置未能确认保存，请在管理页检查配置状态后再操作。' };
    }
  }
  return { read, readForAccess, trustedOwner, transact, command,
    captureAccess({ userId, accountId, capability = 'chat', initialUsers = readForAccess() }) {
      return createAccessLease({ initialUsers, getUsers: readForAccess, userId, accountId, capability });
    } };
}
export const userRegistry = createUserRegistry();
