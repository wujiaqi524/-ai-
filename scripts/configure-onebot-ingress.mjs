// Configure only the existing local callback's HMAC token. Never sends QQ content or restarts QQ.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash, createHmac } from 'node:crypto';
import { atomicRegistryWrite } from '../companion/app/user-registry.mjs';
import { resolveNapcatWebuiPort } from '../companion/app/napcat-instance.mjs';
const apply = process.argv.includes('--apply');
const check = process.argv.includes('--check');
const probe = process.argv.includes('--probe');
const app = fileURLToPath(new URL('../companion/app/', import.meta.url));
const configDir = 'C:/ProgramData/NapCatQQ Desktop/components/NapCatQQ/config';
const webui = JSON.parse(fs.readFileSync(path.join(configDir, 'webui.json'), 'utf8'));
if (webui.enable2FA) throw Error('Interactive WebUI authentication required; defer until user is awake');
const base = 'http://127.0.0.1:' + resolveNapcatWebuiPort({ configuredPort: Number(webui.port) });
let credential;
async function read(url, body = {}) {
  const response = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { 'content-type': 'application/json', ...(credential && url.startsWith(base + '/') ? { authorization: 'Bearer ' + credential } : {}) }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw Error('Local configuration request failed');
  return result;
}
const login = await read(base + '/api/auth/login', { hash: createHash('sha256').update(webui.token + '.napcat').digest('hex') });
credential = login.data?.Credential;
if (!credential) throw Error('Local WebUI authentication unavailable');
const current = await read(base + '/api/OB11Config/GetConfig');
if (current.code !== 0 || !current.data?.network?.httpClients) throw Error('OneBot configuration unavailable');
const cfg = structuredClone(current.data);
const accounts = (await read('http://127.0.0.1:3081/self/api/qq-get')).value?.accounts;
if (!Array.isArray(accounts)) throw Error('Companion account configuration unavailable');
const file = path.join(app, 'onebot-ingress.json');
const bindings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { schemaVersion: 1, accounts: {} };
let matched = 0;
let needsRepair = false;
let probeTarget;
for (const client of cfg.network.httpClients.filter(c => c.enable)) {
  const url = new URL(client.url);
  const match = url.pathname.match(/^(?:\/self\/api)?\/qq\/onebot\/([\w-]+)$/u);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.port !== '9527' || !match) continue;
  const account = accounts.find(a => a.id === match[1] && a.enabled);
  if (!account || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/u.test(account.apiBase)) throw Error('Callback account is not an enabled local bot');
  const response = await fetch(account.apiBase + '/get_login_info', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
    headers: { 'content-type': 'application/json', ...(account.accessToken ? { authorization: 'Bearer ' + account.accessToken } : {}) }, body: '{}' });
  const bot = await response.json();
  if (!response.ok || bot.retcode !== 0 || !/^[1-9]\d{4,14}$/u.test(String(bot.data?.user_id))) throw Error('Bot identity unavailable');
  const old = bindings.accounts[account.id];
  if (old && (old.selfId !== String(bot.data.user_id) || old.apiBase !== account.apiBase)) throw Error('Existing bot binding differs; review before rebinding');
  const secret = typeof old?.secret === 'string' && old.secret.length >= 32 ? old.secret : randomBytes(32).toString('hex');
  needsRepair ||= !old || old.secret !== secret || client.token !== secret;
  bindings.accounts[account.id] = { selfId: String(bot.data.user_id), apiBase: account.apiBase, secret };
  probeTarget = { url: client.url, selfId: String(bot.data.user_id), secret };
  client.token = secret; matched++;
}
if (matched !== 1) throw Error('Expected one unambiguous local callback; nothing applied');
console.log(JSON.stringify({ mode: apply ? 'apply' : check ? 'check' : 'preview', matchedCallbacks: matched, needsRepair, signature: 'HMAC-SHA1', pinsBotIdentity: true, sendsMessages: false }));
if (check && needsRepair && !apply) process.exit(1);
if (apply && needsRepair) {
  const backup = path.join(app, 'backup', 'onebot-ingress-' + new Date().toISOString().replace(/[:.]/gu, '-'));
  fs.mkdirSync(backup, { recursive: true });
  fs.writeFileSync(path.join(backup, 'onebot-config.json'), JSON.stringify(current.data, null, 2), { flag: 'wx', mode: 0o600 });
  const configs = fs.readdirSync(configDir).filter(f => /^onebot.*\.json$/u.test(f));
  for (const name of configs) fs.copyFileSync(path.join(configDir, name), path.join(backup, name));
  if (fs.existsSync(file)) fs.copyFileSync(file, path.join(backup, 'onebot-ingress.json'));
  atomicRegistryWrite(file, JSON.stringify(bindings, null, 2) + '\n');
  const applied = await read(base + '/api/OB11Config/SetConfig', { config: JSON.stringify(cfg) });
  if (applied.code !== 0) throw Error('NapCat did not confirm configuration update; ingress remains fail-closed');
  const after = await read(base + '/api/OB11Config/GetConfig');
  if (after.code !== 0 || !cfg.network.httpClients.every(client => after.data?.network?.httpClients?.some(c => c.name === client.name && c.url === client.url && c.token === client.token))) throw Error('Callback configuration readback unconfirmed');
  console.log(JSON.stringify({ applied: true, hotReloadConfirmed: true, backupCreated: true, requiresQrScan: false }));
}
if (probe && (!needsRepair || apply)) {
  // A signed meta-event exercises the actual callback and authentication only.
  // It cannot enter chat/model/send paths and is not evidence of a real QQ message.
  const before = (await read('http://127.0.0.1:3081/self/api/access-status')).value?.ingress?.authenticatedEvents;
  if (!Number.isSafeInteger(before)) throw Error('Ingress counter unavailable');
  const raw = JSON.stringify({ time: Math.floor(Date.now() / 1000), self_id: Number(probeTarget.selfId),
    post_type: 'meta_event', meta_event_type: 'heartbeat', status: { online: true }, interval: 0 });
  const result = await fetch(probeTarget.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { 'content-type': 'application/json', 'x-self-id': probeTarget.selfId,
      'x-signature': 'sha1=' + createHmac('sha1', probeTarget.secret).update(raw).digest('hex') }, body: raw });
  if (!result.ok) throw Error('Callback HTTP probe failed');
  const after = (await read('http://127.0.0.1:3081/self/api/access-status')).value?.ingress?.authenticatedEvents;
  if (!Number.isSafeInteger(after) || after <= before) throw Error('Callback authentication probe failed');
  console.log(JSON.stringify({ callbackAuthenticationVerified: true, syntheticMetaEvent: true, realQqMessageVerified: false, sendsMessages: false }));
}
