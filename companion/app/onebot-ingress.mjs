import fs from 'node:fs';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { platformUserId } from './access-policy.mjs';

export const ONEBOT_INGRESS_VERSION = 'onebot-ingress-20261201b';
export function createOnebotIngress({ loadBindings = () => JSON.parse(fs.readFileSync(new URL('./onebot-ingress.json', import.meta.url), 'utf8')), now = Date.now } = {}) {
  let lastAuthenticatedAt = null, authenticatedEvents = 0;
  let lastMessageAt = null, messageEvents = 0, metaEvents = 0;
  let rejectedEvents = 0, lastRejectedAt = null, lastRejectedReason = null;
  const rejections = {}, observedAccounts = new Map();
  const reject = reason => {
    rejectedEvents++; rejections[reason] = (rejections[reason] ?? 0) + 1;
    lastRejectedAt = new Date(now()).toISOString(); lastRejectedReason = reason;
    return null;
  };
  // Synchronous validation happens before deduplication, role lookup, history or model work.
  function authenticate({ accounts, accountId, body, headers = {}, raw }) {
    try {
      if (typeof raw !== 'string' || !raw || !platformUserId(body?.self_id)) return reject('invalid-event');
      const bindings = loadBindings();
      if (bindings.schemaVersion !== 1 || !bindings.accounts) return reject('binding-unavailable');
      const selected = accounts.filter(a => a.enabled && (!accountId || a.id === accountId)).filter(a => {
        const binding = bindings.accounts[a.id];
        return binding && binding.selfId === String(body.self_id) && binding.apiBase === a.apiBase;
      });
      if (selected.length !== 1) return reject('identity-mismatch');
      const account = selected[0], binding = bindings.accounts[account.id];
      if (typeof binding.secret !== 'string' || binding.secret.length < 32) return reject('binding-unavailable');
      const supplied = headers['x-signature'];
      if (typeof supplied !== 'string' || !/^sha1=[a-f0-9]{40}$/u.test(supplied)) return reject('signature-missing-or-invalid');
      const expected = 'sha1=' + createHmac('sha1', binding.secret).update(raw).digest('hex');
      if (!timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return reject('signature-mismatch');
      if (!Number.isSafeInteger(body.time) || Math.abs(now() - body.time * 1000) > 300000) return reject('event-expired');
      if (headers['x-self-id'] != null && String(headers['x-self-id']) !== binding.selfId) return reject('identity-mismatch');
      lastAuthenticatedAt = new Date(now()).toISOString(); authenticatedEvents++;
      const observation = observedAccounts.get(account.id) ?? { authenticatedEvents: 0, messageEvents: 0, metaEvents: 0,
        lastAuthenticatedAt: null, lastMessageAt: null };
      observation.authenticatedEvents++; observation.lastAuthenticatedAt = lastAuthenticatedAt;
      if (body.post_type === 'message' && ['private', 'group'].includes(body.message_type) && platformUserId(body.user_id)) {
        messageEvents++; lastMessageAt = lastAuthenticatedAt;
        observation.messageEvents++; observation.lastMessageAt = lastMessageAt;
      } else if (body.post_type === 'meta_event') { metaEvents++; observation.metaEvents++; }
      observedAccounts.set(account.id, observation);
      return account;
    } catch { return reject('binding-unavailable'); }
  }
  function status() {
    let configuredAccounts = 0;
    try { const cfg = loadBindings(); if (cfg.schemaVersion === 1) configuredAccounts = Object.values(cfg.accounts ?? {}).filter(b => platformUserId(b.selfId) && typeof b.secret === 'string' && b.secret.length >= 32).length; } catch {}
    return { version: ONEBOT_INGRESS_VERSION, configuredAccounts, lastAuthenticatedAt, authenticatedEvents,
      lastMessageAt, messageEvents, metaEvents, rejectedEvents, lastRejectedAt, lastRejectedReason,
      rejections: { ...rejections }, accounts: Object.fromEntries([...observedAccounts].map(([id, value]) => [id, { ...value }])) };
  }
  return { authenticate, status };
}
export const onebotIngress = createOnebotIngress();
