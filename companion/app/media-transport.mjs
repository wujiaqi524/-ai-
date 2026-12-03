// Read-only gates for a specific configured bot. Never sends, retries, or waits for reconnection.
import { withDeadline } from './deadline.mjs';

export const MEDIA_TRANSPORT_VERSION = 'media-transport-20261129a';
const unavailable = reason => Object.assign(Error('QQ media transport unavailable'), { code: 'transport-unavailable', reason });
const safeReason = error => error?.code === 'transport-unavailable' ? error.reason
  : error?.name === 'TimeoutError' ? 'probe-timeout' : 'probe-unavailable';

export function createMediaTransportGate({ accountId, expectedAccount, getAccounts, fetchFn = globalThis.fetch,
  timeoutMs = 3000, maxAgeMs = 120000, now = Date.now } = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || !Number.isSafeInteger(maxAgeMs) || maxAgeMs < 1) throw RangeError('Invalid media deadline');
  const expiresAt = now() + maxAgeMs;
  let binding;
  async function assertReady({ signal, stage = 'before-start' } = {}) {
    signal?.throwIfAborted();
    if (now() >= expiresAt) throw unavailable('task-expired');
    try {
      return await withDeadline(async probeSignal => {
        const read = async (url, headers = {}) => {
          probeSignal.throwIfAborted();
          const response = await fetchFn(url, { method: 'POST', redirect: 'error',
            headers: { 'content-type': 'application/json', ...headers }, body: '{}', signal: probeSignal });
          if (!response.ok) throw unavailable([401, 403].includes(response.status) ? 'authentication-error' : 'probe-http-error');
          return response.json();
        };
        const accounts = getAccounts ? await getAccounts(probeSignal)
          : await read('http://127.0.0.1:3081/self/api/qq-get').then(value => {
            if (value?.ok !== true) throw unavailable('account-config-unavailable');
            return value.value?.accounts;
          });
        probeSignal.throwIfAborted();
        if (!Array.isArray(accounts)) throw unavailable('account-config-unavailable');
        const enabled = accounts.filter(a => a?.enabled === true);
        // Legacy callers may omit the ID only when one configured account is unambiguous.
        const selected = accountId == null ? enabled : enabled.filter(a => a.id === accountId);
        if (selected.length !== 1) throw unavailable(selected.length > 1 ? 'account-ambiguous' : 'account-unavailable');
        const account = selected[0];
        const url = new URL(account.apiBase);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw unavailable('invalid-api-address');
        const cfg = { id: account.id, apiBase: url.href.replace(/\/$/u, ''), accessToken: account.accessToken ?? '' };
        if (expectedAccount && (expectedAccount.id !== cfg.id
          || new URL(expectedAccount.apiBase).href.replace(/\/$/u, '') !== cfg.apiBase
          || (expectedAccount.accessToken ?? '') !== cfg.accessToken)) throw unavailable('account-changed');
        if (binding && (binding.id !== cfg.id || binding.apiBase !== cfg.apiBase || binding.accessToken !== cfg.accessToken)) throw unavailable('account-changed');
        const headers = cfg.accessToken ? { authorization: 'Bearer ' + cfg.accessToken } : {};
        const [login, status] = await Promise.all([read(cfg.apiBase + '/get_login_info', headers), read(cfg.apiBase + '/get_status', headers)]);
        const userId = String(login?.data?.user_id ?? '');
        if (login?.retcode !== 0 || (login.status != null && login.status !== 'ok') || !/^\d{5,15}$/u.test(userId)) throw unavailable('not-logged-in');
        if (status?.retcode !== 0 || (status.status != null && status.status !== 'ok')
          || status.data?.online !== true || (status.data.good !== undefined && status.data.good !== true)) throw unavailable('qq-offline-or-unconfirmed');
        if (binding && binding.userId !== userId) throw unavailable('bot-identity-changed');
        probeSignal.throwIfAborted();
        if (now() >= expiresAt) throw unavailable('task-expired');
        binding = { ...cfg, userId };
        // Private process-local configuration. Callers must never serialize this object.
        return { id: cfg.id, apiBase: cfg.apiBase, accessToken: cfg.accessToken };
      }, { timeout: timeoutMs, signal });
    } catch (error) {
      signal?.throwIfAborted();
      throw Object.assign(unavailable(safeReason(error)), { stage });
    }
  }
  return { assertReady };
}
