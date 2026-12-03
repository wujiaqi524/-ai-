// Platform identities and permissions. Names, chat content and relationship scores are never authority.
export const ACCESS_POLICY_VERSION = 'access-policy-20261130a';
export const ACCESS_LEASE_VERSION = 'access-lease-20261202a';
// A request remains bound to the admission epoch, even if a member is removed
// and re-added between two asynchronous checks. Never use the global registry
// revision here: another friend's nickname/role edit must not cancel this user.
export function accessFingerprint(users, userId) {
  const id = platformUserId(userId);
  if (!id || users?.unavailable) return null;
  const scopes = name => Array.isArray(users?.[name]?.[id]) ? [...users[name][id]].sort() : users?.[name]?.[id] ?? null;
  return JSON.stringify([users.owner, users.roles?.[id] ?? 'guest', scopes('memberScopes'), scopes('adminScopes'), users.grants?.[id] ?? null]);
}
export function createAccessLease({ initialUsers, getUsers, userId, accountId = '', capability = 'chat' }) {
  const original = accessFingerprint(initialUsers, userId), epoch = initialUsers?.accessEpochs?.[userId] ?? 0;
  let revoked = !original || !permits(initialUsers, resolvePrincipal(initialUsers, userId, { accountId }), capability);
  return () => {
    if (revoked) return false;
    try {
      const users = getUsers();
      revoked = accessFingerprint(users, userId) !== original || (users?.accessEpochs?.[userId] ?? 0) !== epoch
        || !permits(users, resolvePrincipal(users, userId, { accountId }), capability);
    } catch { revoked = true; }
    return !revoked;
  };
}
export const ROLES = Object.freeze(['owner', 'admin', 'user', 'guest', 'blocked']);
export const CAPABILITIES = Object.freeze(['chat', 'vision', 'asr', 'tts', 'gallery', 'generate', 'memory', 'preferences', 'tasks', 'members', 'friends', 'global', 'publish']);
const ordinary = ['chat', 'vision', 'asr', 'tts', 'gallery', 'memory', 'preferences', 'tasks'];
export function platformUserId(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  const id = String(value);
  return /^[1-9]\d{4,14}$/u.test(id) ? id : null;
}
export function canonicalRole(role) { return role === 'none' ? 'guest' : ROLES.includes(role) ? role : 'blocked'; }
export function resolvePrincipal(users, userId, { ownerId = users?.owner, accountId = '' } = {}) {
  const id = platformUserId(userId), owner = platformUserId(ownerId);
  // An unlisted identity is always a guest; defaultRole can never grant access.
  const configured = id && Object.hasOwn(users?.roles ?? {}, id) ? users.roles[id] : 'guest';
  const role = id && id === owner ? 'owner' : configured === 'owner' ? 'blocked' : canonicalRole(configured);
  return Object.freeze({ platform: 'qq', userId: id, accountId: String(accountId), role: id ? role : 'blocked', owner: !!id && id === owner });
}
export function permits(users, principal, capability, { available = true, quota = true, task = true } = {}) {
  if (!principal?.userId || !CAPABILITIES.includes(capability) || !available || !quota || !task) return false;
  if (principal.role === 'owner') return true;
  if (!['admin', 'user'].includes(principal.role)) return false;
  const memberScope = users?.memberScopes?.[principal.userId];
  if (memberScope && (!Array.isArray(memberScope) || !memberScope.length
    || (principal.accountId && !memberScope.includes(principal.accountId)))) return false;
  if (ordinary.includes(capability)) return true;
  if (capability === 'generate') return users?.grants?.[principal.userId]?.generate === true;
  if (['members', 'friends'].includes(capability) && principal.role === 'admin') {
    return !!principal.accountId && (users?.adminScopes?.[principal.userId] ?? []).includes(principal.accountId);
  }
  return false;
}
export function maySetRole(users, actor, targetId, nextRole) {
  const target = resolvePrincipal(users, targetId, { accountId: actor?.accountId });
  if (!actor?.accountId || !target.userId || !['admin', 'user', 'guest', 'blocked'].includes(nextRole)) return false;
  if (target.owner || actor.userId === target.userId) return false;
  if (actor.role === 'owner') return true;
  const scope = users?.memberScopes?.[target.userId];
  // A global legacy assignment shared by several bots cannot be changed by a single-bot delegate.
  const localTarget = target.role === 'guest' || (Array.isArray(scope) && scope.length === 1 && scope[0] === actor.accountId);
  return permits(users, actor, 'members') && localTarget && target.role !== 'admin' && nextRole !== 'admin';
}
