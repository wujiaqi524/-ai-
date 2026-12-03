// Read-only checks; hold credentials in memory and report only booleans/counts.
import fs from 'node:fs/promises';
async function post(url, token) {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json',
    ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: '{}', signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw Error('QQ recovery check HTTP failure');
  return response.json();
}
const configured = await post('http://127.0.0.1:3081/self/api/qq-get');
if (!configured.ok) throw Error('Account configuration unavailable');
const accounts = configured.value.accounts.filter(account => account.enabled);
const checks = [];
for (const account of accounts) {
  const base = account.apiBase.replace(/\/$/u, '');
  const [login, status] = await Promise.all([post(base + '/get_login_info', account.accessToken), post(base + '/get_status', account.accessToken)]);
  const expected = String(account.selfId ?? account.self_id ?? account.botId ?? '');
  let boundConfigVerified = false, eventPushConfigured = false;
  if (/^\d+$/u.test(String(login.data?.user_id ?? ''))) {
    const network = JSON.parse(await fs.readFile('C:/ProgramData/NapCatQQ Desktop/components/NapCatQQ/config/onebot11_'
      + login.data.user_id + '.json', 'utf8')).network;
    const endpoint = new URL(account.apiBase);
    boundConfigVerified = network.httpServers?.some(server => server.enable === true
      && Number(server.port) === Number(endpoint.port) && String(server.token ?? '') === String(account.accessToken ?? '')) === true;
    eventPushConfigured = network.httpClients?.some(client => {
      if (!client.enable) return false;
      try { const url = new URL(client.url); return ['127.0.0.1', 'localhost'].includes(url.hostname) && url.port === '9527'; }
      catch { return false; }
    }) === true;
  }
  checks.push({ loginInfoAvailable: login.retcode === 0 && Boolean(login.data?.user_id),
    expectedAccountConfigured: Boolean(expected),
    accountMatchesIfConfigured: expected ? String(login.data?.user_id) === expected : null,
    online: status.retcode === 0 && status.data?.online === true,
    healthy: status.retcode === 0 && status.data?.good === true,
    boundConfigVerified, eventPushConfigured });
}
const report = { checkedAt: new Date().toISOString(), configuredEnabledAccounts: accounts.length, checks,
  allOnline: checks.length > 0 && checks.every(check => check.loginInfoAvailable && check.online && check.healthy
    && check.boundConfigVerified && check.accountMatchesIfConfigured !== false),
  qqMessagesSent: 0, realInboundDeliveryVerified: false };
await fs.writeFile('docs/review-20261129/qq-recovery/transport-verification.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
if (!report.allOnline) process.exitCode = 1;
