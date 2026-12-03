import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { withDeadline } from './deadline.mjs';

const componentRoot = 'C:\\ProgramData\\NapCatQQ Desktop\\components';
const managerExe = 'E:\\NapCatQQ-Desktop.exe';
const normalize = value => typeof value === 'string' ? path.win32.normalize(value).toLowerCase() : '';
const failure = code => Object.assign(Error('Local QQ recovery unavailable'), { code });
export function readManagedQqRuntime() {
  const script = "$p=@(Get-CimInstance Win32_Process | Where-Object {$_.Name -in @('NapCatQQ-Desktop.exe','NapCatWinBootMain.exe','QQ.exe')} | ForEach-Object {[pscustomobject]@{pid=$_.ProcessId;parent=$_.ParentProcessId;exe=$_.ExecutablePath;started=$(if($_.CreationDate){$_.CreationDate.ToUniversalTime().ToString('o')}else{''})}});$l=@(Get-NetTCPConnection -State Listen | ForEach-Object {[pscustomobject]@{port=$_.LocalPort;pid=$_.OwningProcess}});[pscustomobject]@{processes=$p;listeners=$l}|ConvertTo-Json -Depth 5 -Compress";
  return JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 7000, maxBuffer: 1024 * 1024 }).replace(/^\uFEFF/u, ''));
}
export function resolveManagedQqWebui(snapshot, { configuredPort, apiPort, root = componentRoot, desktop = managerExe } = {}) {
  if (![configuredPort, apiPort].every(port => Number.isInteger(port) && port > 0 && port <= 65535)
      || !Array.isArray(snapshot?.processes) || !Array.isArray(snapshot?.listeners)) throw failure('invalid-runtime');
  const processes = new Map();
  for (const row of snapshot.processes) {
    if (!Number.isSafeInteger(row.pid) || row.pid < 1 || processes.has(row.pid)) throw failure('invalid-runtime');
    processes.set(row.pid, row);
  }
  const boots = snapshot.processes.filter(row => normalize(row.exe) === normalize(path.win32.join(root, 'NapCatQQ', 'NapCatWinBootMain.exe'))
    && normalize(processes.get(row.parent)?.exe) === normalize(desktop));
  const owners = [...new Set(snapshot.listeners.filter(row => row.port === apiPort).map(row => row.pid))];
  if (owners.length > 1) throw failure('ambiguous-runtime');
  if (!boots.length) throw failure(owners.length ? 'invalid-runtime' : 'runtime-not-ready');
  const candidates = [];
  let apiTreeFound = false;
  for (const boot of boots) {
    const ids = new Set([boot.pid]); let changed;
    do { changed = false; for (const row of snapshot.processes) if (ids.has(row.parent) && !ids.has(row.pid)) { ids.add(row.pid); changed = true; } } while (changed);
    if (owners.length && !ids.has(owners[0])) continue;
    if (owners.length) apiTreeFound = true;
    const ports = snapshot.listeners.filter(row => ids.has(row.pid) && (!owners.length || row.pid === owners[0])
      && row.port >= configuredPort && row.port <= Math.min(configuredPort + 100, 65535) && row.port !== apiPort)
      .filter(row => {
        const exe = processes.get(row.pid)?.exe;
        const relative = path.win32.relative(normalize(path.win32.join(root, 'QQ')), normalize(exe));
        return exe && path.win32.basename(exe).toLowerCase() === 'qq.exe' && relative && !relative.startsWith('..') && !path.win32.isAbsolute(relative);
      });
    const unique = [...new Set(ports.map(row => row.port))];
    const port = owners.length && unique.includes(configuredPort) ? configuredPort : unique.length === 1 ? unique[0] : null;
    if (!port && unique.length) throw failure('ambiguous-runtime');
    if (!port) continue;
    const pids = [...new Set(ports.filter(row => row.port === port).map(row => row.pid))];
    if (pids.length !== 1) throw failure('ambiguous-runtime');
    const owner = processes.get(pids[0]), manager = processes.get(boot.parent);
    if ([manager, boot, owner].some(row => !row?.started)) throw failure('invalid-runtime');
    candidates.push({ port, apiAvailable: owners.length === 1,
      lease: JSON.stringify([manager, boot, owner].map(row => [row.pid, row.started, normalize(row.exe)])) });
  }
  if (owners.length && !apiTreeFound) throw failure('invalid-runtime');
  if (!owners.length && boots.length > 1) throw failure('ambiguous-runtime');
  if (candidates.length !== 1) throw failure(candidates.length ? 'ambiguous-runtime' : 'runtime-not-ready');
  return candidates[0];
}

export async function recoverConfiguredQqLogin({ account, binding, webui, readRuntime = readManagedQqRuntime,
  fetchFn = globalThis.fetch, apply = false, timeoutMs = 20000 } = {}) {
  let attempted = false;
  const result = (state, reason, retryable = false) => ({ state, reason, attempted, retryable, settingsChanged: false, sendsMessages: false });
  let url;
  try { url = new URL(account?.apiBase); } catch { return result('blocked', 'invalid-account-binding'); }
  if (account?.enabled !== true || url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.username || url.password
      || url.pathname !== '/' || url.search || url.hash || binding?.apiBase !== account.apiBase || !/^[1-9]\d{4,14}$/u.test(String(binding?.selfId ?? '')))
    return result('blocked', 'invalid-account-binding');
  if (!Number.isInteger(Number(webui?.port)) || Number(webui.port) < 1 || Number(webui.port) > 65535) return result('blocked', 'invalid-webui-config');
  const target = String(binding.selfId), ports = { configuredPort: Number(webui.port), apiPort: Number(url.port || 80) };
  try {
    return await withDeadline(async signal => {
      const post = async (endpoint, body = {}, credential) => {
        signal.throwIfAborted();
        const response = await fetchFn(endpoint, { method: 'POST', redirect: 'error',
          headers: { 'content-type': 'application/json', ...(credential ? { authorization: 'Bearer ' + credential } : {}) },
          body: JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]) });
        if (!response.ok) throw failure([401, 403].includes(response.status) ? 'local-auth-unavailable' : 'local-service-unavailable');
        const value = await response.json();
        signal.throwIfAborted();
        return value;
      };
      const probe = async () => {
        try {
          const login = await post(url.origin + '/get_login_info', {}, account.accessToken);
          if (login.retcode !== 0 || !login.data?.user_id) return 'unknown';
          if (String(login.data.user_id) !== target) return 'different-account';
          const online = await post(url.origin + '/get_status', {}, account.accessToken);
          return online.retcode === 0 && online.data?.online === true ? 'ready' : 'unknown';
        } catch (error) { return error.code === 'local-auth-unavailable' ? 'auth-required' : 'unknown'; }
      };
      const instance = resolveManagedQqWebui(await readRuntime(), ports);
      if (instance.apiAvailable) {
        const state = await probe();
        if (state === 'ready') return result('ready', 'already-online');
        if (state === 'different-account') return result('blocked', 'different-account-online');
        if (state === 'auth-required') return result('blocked', 'onebot-auth-required');
      }
      if (webui.enable2FA) return result('manual', 'webui-confirmation-required');
      if (typeof webui.token !== 'string' || !webui.token || webui.token.length > 4096) return result('blocked', 'invalid-webui-config');
      const recheck = async () => {
        const current = resolveManagedQqWebui(await readRuntime(), ports);
        if (current.lease !== instance.lease || current.port !== instance.port) throw failure('runtime-changed');
      };
      await recheck();
      const base = `http://127.0.0.1:${instance.port}/api`;
      const auth = await post(base + '/auth/login', { hash: createHash('sha256').update(webui.token + '.napcat').digest('hex') });
      const credential = auth.data?.Credential;
      if (auth.code !== 0 || typeof credential !== 'string' || !credential) return result('manual', 'webui-auth-required');
      const ui = (route, body = {}) => post(base + '/QQLogin/' + route, body, credential);
      const status = await ui('CheckLoginStatus');
      if (status.code !== 0) return result('pending', 'login-status-unavailable', true);
      if (status.data?.isLogin === true) {
        const state = await probe();
        return state === 'ready' ? result('ready', 'already-online') : state === 'different-account'
          ? result('blocked', 'different-account-online') : result('pending', 'onebot-initializing', true);
      }
      const eligible = value => value?.isLogin === false && value.coreReady === false && value.loginPhase === 'waiting_qrcode';
      if (!eligible(status.data)) return result('pending', 'login-in-progress', true);
      const list = await ui('GetQuickLoginList');
      if (list.code !== 0 || !Array.isArray(list.data)) return result('manual', 'cached-login-unavailable');
      if (!list.data.some(row => String(typeof row === 'string' || typeof row === 'number' ? row : row?.uin ?? '') === target)) return result('manual', 'configured-account-not-cached');
      if (!apply) return result('recoverable', 'configured-account-cached');
      await recheck();
      const current = await ui('CheckLoginStatus');
      if (current.code !== 0 || !eligible(current.data)) return result('pending', 'login-state-changed', true);
      signal.throwIfAborted();
      attempted = true; // A timeout may happen after login was accepted; never repeat it.
      const login = await ui('SetQuickLogin', { uin: target });
      return login.code === 0 ? result('requested', 'cached-login-requested') : result('manual', 'cached-login-rejected');
    }, { timeout: timeoutMs, message: 'Local QQ recovery timed out' });
  } catch (error) {
    if (attempted) return result('pending', 'login-result-unconfirmed');
    if (['ambiguous-runtime', 'runtime-changed', 'invalid-runtime'].includes(error.code)) return result('blocked', error.code);
    return result('pending', 'local-login-service-not-ready', true);
  }
}
