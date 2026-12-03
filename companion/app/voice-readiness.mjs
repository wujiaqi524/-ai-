// Read-only checks. Never generates a message or calls any send endpoint.
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { withDeadline } from './deadline.mjs';

export async function checkVoiceReadiness({ baseUrl = 'http://127.0.0.1:3081', fetchFn = globalThis.fetch, timeoutMs = 3000,
  getRuntime, getAccounts } = {}) {
  const request = (url, headers = {}) => withDeadline(async signal => {
    const response = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}', signal });
    if (!response.ok) throw Error('http-error');
    return response.json();
  }, { timeout: timeoutMs });
  let runtime;
  try {
    const response = getRuntime ? { ok: true, value: await getRuntime() } : await request(baseUrl + '/self/api/voice-status');
    if (response.ok !== true || !response.value?.loadedAt) throw Error('voice-runtime-not-loaded');
    runtime = response.value;
  } catch { return { ready: false, stage: 'chat-runtime', reason: 'chat-unavailable-or-needs-reload', qq: [] }; }
  const speechReady = (runtime.speech?.authorized ?? runtime.speech?.reviewed) === true && runtime.speech?.identityVerified === true && runtime.speech?.engineFiles?.ready !== false;
  let accounts;
  try {
    const response = getAccounts ? { ok: true, value: { accounts: await getAccounts() } } : await request(baseUrl + '/self/api/qq-get');
    if (!response.ok || !Array.isArray(response.value?.accounts)) throw Error('invalid-accounts');
    accounts = response.value.accounts.filter(account => account.enabled);
  } catch { return { ready: false, speechReady, runtime, stage: 'qq-config', reason: 'qq-config-unavailable', qq: [] }; }
  const qq = await Promise.all(accounts.map(async account => {
    let origin = 'invalid-url';
    try {
      const url = new URL(account.apiBase);
      if (!['http:', 'https:'].includes(url.protocol)) throw Error('invalid-url');
      origin = url.origin;
      const result = await request(account.apiBase.replace(/\/$/u, '') + '/get_login_info',
        account.accessToken ? { authorization: 'Bearer ' + account.accessToken } : {});
      return { origin, reachable: true, loggedIn: result.retcode === 0 && !!result.data?.user_id };
    } catch { return { origin, reachable: false, loggedIn: false }; }
  }));
  const online = qq.some(account => account.loggedIn);
  const ready = speechReady && runtime.enabled === true && online;
  return { ready, speechReady, runtime, qq, stage: ready ? 'ready-for-user-test' : runtime.speech?.engineFiles?.ready === false ? 'voice-runtime' : !speechReady ? 'voice-review' : !runtime.enabled ? 'voice-disabled' : 'qq-connection',
    reason: ready ? 'awaiting-real-message-and-playback-test' : runtime.speech?.engineFiles?.ready === false ? 'voice-runtime-files-unavailable' : !speechReady ? 'reviewed-voice-not-ready' : !runtime.enabled ? 'manual-voice-disabled' : online ? 'unknown' : 'no-online-qq-api' };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await checkVoiceReadiness(), null, 2));
}
