import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const launcher = fs.readFileSync(new URL('../../companion/app/start-qq-friendly.ps1', import.meta.url), 'utf8').replace(/^\uFEFF/u, '');
function run({ probeExit = 0, finalReady = true, offline = false, recovery, readyAfter = 2 } = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'friendly-startup-'));
  try {
    // Execute the real orchestration with isolated service and process boundaries.
    const harness = `
function Invoke-TestLauncher { $global:LASTEXITCODE=0 }
function Invoke-TestProbe { Write-Output 'PROBE_CALLED'; $global:LASTEXITCODE=${probeExit} }
function Invoke-TestRecovery {
  $script:recoveries++
  Add-Content -LiteralPath (Join-Path $PSScriptRoot 'recovery-count') -Value 'called'
  $global:LASTEXITCODE=${recovery?.state === 'blocked' ? 1 : recovery?.state === 'manual' ? 2 : 3}
  Write-Output '${JSON.stringify(recovery ?? { state: 'requested', attempted: true, retryable: false, settingsChanged: false, sendsMessages: false })}'
}
function Get-Process { return @{ Id=1 } }
function Test-Path { return $true }
function Start-Sleep { }
$script:checks=0
$script:recoveries=0
function Invoke-RestMethod {
  param($Uri,$Method,$ContentType,$Body,$TimeoutSec)
  if ($Uri -like '*/health') { return @{ok=$true} }
  $script:checks++
  $online = (-not $${offline}) -or ($script:recoveries -gt 0 -and $script:checks -ge ${readyAfter})
  return @{ok=$true; value=@{readiness=@{text=@{canAttempt=($script:checks -gt 1 -and $${finalReady})}}; components=@{transport=@{readyAccounts=[int]$online};chat=@{state='ready'};storage=@{state='ready'}}}}
}
& {
${launcher.replace('& powershell ', '& Invoke-TestLauncher ')
  .replace('& $nodePath $ingressScript ', '& Invoke-TestProbe ')
  .replace('& $nodePath $recoveryScript ', '& Invoke-TestRecovery ')
  .replace('Local\\NimuQDockFriendlyStartup', 'Local\\' + path.basename(temp))
  .replace('.TotalSeconds -ge 5', '.TotalSeconds -ge 0')
  .replace("$logFile = Join-Path $appDirectory 'logs/friendly-startup.log'", "$logFile = Join-Path $PSScriptRoot 'startup.log'")}
} -NoUI
`;
    const file = path.join(temp, 'harness.ps1');
    fs.writeFileSync(file, '\ufeff' + harness);
    const result = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8', timeout: 15000, windowsHide: true });
    const countFile = path.join(temp, 'recovery-count');
    result.recoveries = fs.existsSync(countFile) ? fs.readFileSync(countFile, 'utf8').trim().split(/\r?\n/u).length : 0;
    result.log = fs.existsSync(path.join(temp, 'startup.log')) ? fs.readFileSync(path.join(temp, 'startup.log'), 'utf8') : '';
    return result;
  } finally {
    const resolved = fs.realpathSync(temp), relative = path.relative(fs.realpathSync(os.tmpdir()), resolved);
    assert.ok(relative.startsWith('friendly-startup-') && !relative.includes(path.sep) && !path.isAbsolute(relative));
    fs.rmSync(resolved, { recursive: true, force: true });
  }
}

test('callback repair runs when full readiness is false and succeeds only after final check', () => {
  const result = run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.recoveries, 0);
});
test('successful callback cannot hide a failed final readiness check', () => {
  const result = run({ finalReady: false });
  assert.equal(result.status, 1, result.stdout + result.stderr);
});
test('failed authentication probe prevents startup success', () => {
  const result = run({ probeExit: 1 });
  assert.equal(result.status, 1, result.stdout + result.stderr);
});
test('offline cached login is requested once, then callback and final readiness are checked', () => {
  const r = run({ offline: true, readyAfter: 4 });
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.equal(r.recoveries, 1);
  assert.match(r.log, /PROBE_CALLED/u);
});
test('manual confirmation exits promptly without callback probe or a success claim', () => {
  const r = run({ offline: true, recovery: { state: 'manual', attempted: false, retryable: false, settingsChanged: false, sendsMessages: false } });
  assert.equal(r.status, 2, r.stdout + r.stderr); assert.equal(r.recoveries, 1);
  assert.doesNotMatch(r.log, /PROBE_CALLED/u);
});
test('unverified identity or runtime prevents startup success and callback changes', () => {
  const r = run({ offline: true, recovery: { state: 'blocked', attempted: false, retryable: false, settingsChanged: false, sendsMessages: false } });
  assert.equal(r.status, 1, r.stdout + r.stderr); assert.equal(r.recoveries, 1);
  assert.doesNotMatch(r.log, /PROBE_CALLED/u);
});
test('unconfirmed attempt is not repeated while waiting for readiness', () => {
  const r = run({ offline: true, readyAfter: 5, recovery: { state: 'pending', attempted: true, retryable: false, settingsChanged: false, sendsMessages: false } });
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.equal(r.recoveries, 1);
});
test('retryable initialization can be checked again before a login was attempted', () => {
  const r = run({ offline: true, readyAfter: 3, recovery: { state: 'pending', attempted: false, retryable: true, settingsChanged: false, sendsMessages: false } });
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.equal(r.recoveries, 2);
});
