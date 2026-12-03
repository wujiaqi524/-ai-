// Existing project-bound cached account only. No messages, passwords or config writes.
import fs from 'node:fs';
import { recoverConfiguredQqLogin } from '../companion/app/qq-login-recovery.mjs';
const args = process.argv.slice(2);
if (args.length !== 1 || !['--check', '--recover'].includes(args[0])) {
  console.log(JSON.stringify({ state: 'blocked', reason: 'invalid-arguments', attempted: false, retryable: false, sendsMessages: false }));
  process.exitCode = 1;
} else {
  let loadedAccounts = false;
  try {
    const response = await fetch('http://127.0.0.1:3081/self/api/qq-get', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', redirect: 'error', signal: AbortSignal.timeout(5000) });
    const data = await response.json();
    if (!response.ok || !data.ok) throw Error('account-unavailable');
    loadedAccounts = true;
    const accounts = data.value?.accounts?.filter(account => account.enabled) ?? [];
    if (accounts.length !== 1) throw Error('account-ambiguous');
    const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
    const bindings = read(new URL('../companion/app/onebot-ingress.json', import.meta.url));
    const webui = read('C:/ProgramData/NapCatQQ Desktop/components/NapCatQQ/config/webui.json');
    const result = await recoverConfiguredQqLogin({ account: accounts[0], binding: bindings.accounts?.[accounts[0].id], webui, apply: args[0] === '--recover' });
    console.log(JSON.stringify(result));
    process.exitCode = ['ready', 'recoverable'].includes(result.state) ? 0 : result.state === 'manual' ? 2 : result.retryable || result.state === 'requested' || result.attempted ? 3 : 1;
  } catch {
    console.log(JSON.stringify({ state: loadedAccounts ? 'blocked' : 'pending', reason: loadedAccounts ? 'startup-account-settings-invalid' : 'startup-account-settings-unavailable', attempted: false, retryable: !loadedAccounts, settingsChanged: false, sendsMessages: false }));
    process.exitCode = loadedAccounts ? 1 : 3;
  }
}
