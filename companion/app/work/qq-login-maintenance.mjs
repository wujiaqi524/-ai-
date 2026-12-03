// Local NapCat control only. Never logs tokens, account IDs, QR contents or chats.
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { resolveNapcatWebuiPort } from '../napcat-instance.mjs';
const root = 'C:/ProgramData/NapCatQQ Desktop/components/NapCatQQ';
const config = JSON.parse(await fs.readFile(root + '/config/webui.json', 'utf8'));
// If a bot API is online, its process is authoritative. Never act on a stale
// login window just because it retained the default WebUI port.
const port = resolveNapcatWebuiPort({ configuredPort: Number(config.port) });
const base = `http://127.0.0.1:${port}/api`;
async function call(route, body = {}, credential) {
  let response;
  try { response = await fetch(base + route, { method: 'POST', headers: { 'content-type': 'application/json',
    ...(credential ? { authorization: 'Bearer ' + credential } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) }); }
  catch (error) { throw Error('NapCat request unavailable: ' + route + ' (' + error.name + ')'); }
  const data = await response.json();
  if (!response.ok || data.code !== 0) throw Error('NapCat request failed: ' + route + ' code=' + (data.code ?? response.status));
  return data.data;
}
const auth = await call('/auth/login', { hash: createHash('sha256').update(config.token + '.napcat').digest('hex') });
const credential = auth.Credential ?? auth.credential;
if (!credential) throw Error('NapCat credential format unavailable: ' + Object.keys(auth).join(','));
const status = await call('/QQLogin/CheckLoginStatus', {}, credential);
const list = await call('/QQLogin/GetQuickLoginListNew', {}, credential).catch(() => []);
const quick = await call('/QQLogin/GetQuickLoginQQ', {}, credential).catch(() => null);
const accounts = Array.isArray(list) ? list : [];
const target = String(config.autoLoginAccount || (typeof quick === 'string' ? quick : quick?.uin) || '');
const report = { checkedAt: new Date().toISOString(), loggedIn: status.isLogin === true,
  coreReady: status.coreReady === true,
  phase: status.loginPhase ?? null, statusKeys: Object.keys(status).filter(key => !/qr|uin|token|nick|url/i.test(key)),
  quickLoginAccounts: accounts.length, configuredTarget: Boolean(target),
  targetInQuickLoginList: accounts.some(account => String(account.uin ?? account) === target),
  currentErrorCode: status.loginError?.code ?? status.loginError?.errorCode ?? null,
  quickLoginRequested: false, qqMessagesSent: 0 };
if (process.argv.includes('--restart') && status.coreReady !== true) {
  await call('/QQLogin/RestartNapCat', {}, credential);
  report.napcatRestartRequested = true;
}
if (process.argv.includes('--quick') && !report.loggedIn) {
  if (!target || !report.targetInQuickLoginList) throw Error('No verified configured account for quick login');
  await call('/QQLogin/SetQuickLogin', { uin: target }, credential);
  report.quickLoginRequested = true;
}
if (process.argv.includes('--qr') && !report.loggedIn) {
  const result = await call('/QQLogin/GetQQLoginQrcode', {}, credential);
  const qr = result.qrcode;
  if (typeof qr !== 'string' || !qr) throw Error('QQ QR unavailable');
  const file = 'companion/app/work/qq-recovery-login.png';
  if (qr.startsWith('data:image/png;base64,')) await fs.writeFile(file, Buffer.from(qr.split(',')[1], 'base64'));
  else {
    const url = new URL(qr);
    if (!['https:', 'http:'].includes(url.protocol) || !/(^|\.)qq\.com$/u.test(url.hostname)) throw Error('Unexpected QQ login QR host');
    const require = createRequire(path.resolve('companion/dsh-home/profiles/web/node_modules/dsh-self/package.json'));
    await require('qrcode').toFile(file, qr, { width: 350, margin: 3 });
  }
  report.qrRefreshed = true;
  report.qrImage = file;
}
await fs.mkdir('docs/review-20261129/qq-recovery', { recursive: true });
await fs.writeFile('docs/review-20261129/qq-recovery/login-status.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
