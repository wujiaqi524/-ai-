import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const RECEPTION_STATUS_VERSION = 'reception-status-20261201b';
const CONFIG_DIRECTORY = 'C:/ProgramData/NapCatQQ Desktop/components/NapCatQQ/config';
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
const rejectReasons = new Set(['invalid-event', 'binding-unavailable', 'identity-mismatch',
  'signature-missing-or-invalid', 'signature-mismatch', 'event-expired']);

// Read local persisted configuration only. Never mutates NapCat, authenticates to
// its WebUI, sends a probe or exposes bot IDs, addresses, tokens and event bodies.
export function inspectReceptionStatus({ accounts, ingress = {},
  readBindings = () => JSON.parse(fs.readFileSync(new URL('./onebot-ingress.json', import.meta.url), 'utf8')),
  readConfig = selfId => JSON.parse(fs.readFileSync(path.join(CONFIG_DIRECTORY, `onebot11_${selfId}.json`), 'utf8')),
} = {}) {
  let bindings;
  try { bindings = readBindings(); } catch { }
  const rows = (accounts ?? []).filter(a => a.enabled === true).map(account => {
    const ref = createHash('sha256').update(String(account.id)).digest('hex').slice(0, 12);
    const observed = ingress.accounts?.[account.id] ?? {};
    const events = { authenticatedEvents: count(observed.authenticatedEvents), messageEvents: count(observed.messageEvents),
      metaEvents: count(observed.metaEvents), lastAuthenticatedAt: date(observed.lastAuthenticatedAt), lastMessageAt: date(observed.lastMessageAt) };
    const result = (state, reason) => ({ ref, state, reason, source: 'napcat-persisted-config',
      runtimeConfigVerified: false, events, eventDeliveryVerified: events.messageEvents > 0 });
    const binding = bindings?.schemaVersion === 1 && bindings.accounts?.[account.id];
    if (!binding || !/^[1-9]\d{4,14}$/u.test(binding.selfId) || binding.apiBase !== account.apiBase
      || typeof binding.secret !== 'string' || binding.secret.length < 32) return result('not-configured', 'binding-unavailable');
    let api;
    try { api = new URL(account.apiBase); } catch { return result('not-configured', 'unsupported-configuration'); }
    if (api.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(api.hostname)
      || api.username || api.password || api.search || api.hash || api.pathname !== '/') return result('unknown', 'unsupported-configuration');
    let cfg;
    try { cfg = readConfig(binding.selfId); } catch { return result('unknown', 'callback-config-unavailable'); }
    if (!Array.isArray(cfg?.network?.httpClients)) return result('unknown', 'callback-config-invalid');
    const clients = cfg.network.httpClients.filter(client => {
      try {
        const url = new URL(client.url);
        return url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) && url.port === '9527'
          && !url.username && !url.password && !url.search && !url.hash
          && [`/self/api/qq/onebot/${account.id}`, `/qq/onebot/${account.id}`].includes(url.pathname);
      } catch { return false; }
    });
    if (!clients.length) return result('not-configured', 'callback-address-mismatch');
    const enabled = clients.filter(c => c.enable === true);
    if (!enabled.length) return result('disabled', 'callback-disabled');
    if (enabled.length !== 1) return result('not-configured', 'callback-ambiguous');
    if (enabled[0].token !== binding.secret) return result('not-configured', 'callback-signature-mismatch');
    return result('ready', events.messageEvents > 0 ? 'message-observed' : 'configured-messages-unverified');
  });
  const ready = rows.filter(row => row.state === 'ready').length;
  const reason = !rows.length ? 'no-enabled-account' : ready === rows.length ? 'configuration-consistent'
    : ready ? 'partial-configuration' : rows[0].reason;
  return { version: RECEPTION_STATUS_VERSION, state: !rows.length ? 'not-configured' : ready === rows.length ? 'ready'
    : ready ? 'degraded' : rows.some(r => r.state === 'unknown') ? 'unknown' : 'not-configured', reason, accounts: rows,
    readyAccounts: ready, eventDeliveryVerified: rows.some(row => row.state === 'ready' && row.eventDeliveryVerified),
    observedMessages: rows.reduce((sum, row) => sum + row.events.messageEvents, 0),
    observedMetaEvents: rows.reduce((sum, row) => sum + row.events.metaEvents, 0),
    lastMessageAt: rows.map(row => row.events.lastMessageAt).filter(Boolean).sort().at(-1) ?? null,
    rejectedEvents: count(ingress.rejectedEvents), lastRejectedAt: date(ingress.lastRejectedAt),
    lastRejectedReason: rejectReasons.has(ingress.lastRejectedReason) ? ingress.lastRejectedReason : null,
    rejections: Object.fromEntries([...rejectReasons].filter(key => count(ingress.rejections?.[key]) > 0).map(key => [key, count(ingress.rejections[key])])) };
}
