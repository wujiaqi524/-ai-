export const QQ_SEND_TIMEOUT_MS = 15000;

export function validQqMessageId(value) {
  return (typeof value === 'number' && Number.isSafeInteger(value) && value !== 0)
    || (typeof value === 'string' && /^-?\d{1,20}$/u.test(value) && !/^-?0+$/u.test(value));
}

// A timeout may happen after QQ accepted the message. Never retry automatically.
// Bound both fetch and response-body parsing, even if a transport ignores abort.
export async function sendOnebotMessage(fetchFn, cfg, endpoint, payload, { timeoutMs = QQ_SEND_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const unknown = code => ({ ok: false, state: 'unconfirmed', code, msg: 'QQ delivery unconfirmed; no automatic retry' });
  let timer;
  const deadline = new Promise(resolve => {
    timer = setTimeout(() => { resolve(unknown('timeout')); controller.abort(); }, timeoutMs);
  });
  const request = (async () => {
    try {
      const response = await fetchFn(`${cfg.apiBase}${endpoint}`, {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json', ...(cfg.accessToken ? { authorization: `Bearer ${cfg.accessToken}` } : {}) },
        body: JSON.stringify(payload), signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok) return unknown('http-error');
      if (!data || typeof data !== 'object') return unknown('invalid-response');
      if (data.status === 'async') return unknown('async-response');
      if (typeof data.retcode === 'number' && data.retcode !== 0) {
        return { ok: false, state: 'failed', code: 'api-rejected', retcode: data.retcode,
          msg: String(data.msg ?? data.message ?? 'QQ rejected message').slice(0, 240) };
      }
      if (data.retcode !== 0 || (data.status != null && data.status !== 'ok')) return unknown('invalid-response');
      if (!validQqMessageId(data.data?.message_id)) return unknown('missing-message-id');
      return { ok: true, state: 'sent', messageId: data.data.message_id };
    } catch {
      return unknown(controller.signal.aborted ? 'timeout' : 'transport-error');
    }
  })();
  try { return await Promise.race([request, deadline]); }
  finally { clearTimeout(timer); }
}
