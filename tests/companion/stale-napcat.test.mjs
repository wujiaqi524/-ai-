import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

const source = fs.readFileSync(new URL('../../scripts/retire-stale-napcat.ps1', import.meta.url), 'utf8').replace(/^\uFEFF/u, '');
function run({ onlineTarget = false, loggedIn = false, busy = false, foreignChild = false, reused = false, apply = true } = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'napcat-retire-'));
  try {
    const marker = path.join(temp, 'stopped.txt');
    const harness = `
$script:proc=@(
 [pscustomobject]@{ProcessId=100;ParentProcessId=1;Name='NapCatWinBootMain.exe';ExecutablePath='C:\\ProgramData\\NapCatQQ Desktop\\components\\NapCatQQ\\NapCatWinBootMain.exe';CreationDate='start'},
 [pscustomobject]@{ProcessId=101;ParentProcessId=100;Name='QQ.exe';ExecutablePath='C:\\ProgramData\\NapCatQQ Desktop\\components\\QQ\\QQ.exe';CreationDate='start'}
)
if ($${foreignChild}) { $script:proc[1].ExecutablePath='C:\\Other\\QQ.exe' }
function Get-CimInstance {
 param($ClassName,$Filter)
 if ($Filter) {
   $result=$script:proc | Where-Object ProcessId -eq ([int]($Filter -replace 'ProcessId=',''))
   if ($${reused}) { $result=$result.PSObject.Copy(); $result.CreationDate='reused' }; return $result
 }; return $script:proc
}
function Get-NetTCPConnection {
 param($State,$LocalPort)
 $rows=@([pscustomobject]@{LocalPort=3000;OwningProcess=$(if($${onlineTarget}){101}else{999})},[pscustomobject]@{LocalPort=6099;OwningProcess=101})
 if ($LocalPort) { return $rows | Where-Object LocalPort -eq $LocalPort }; return $rows
}
function Get-Content { return '{"token":"fixture","enable2FA":false}' }
function Invoke-RestMethod {
 param($Uri,$Method,$ContentType,$Body,$TimeoutSec,$Headers)
 if ($Uri -like '*/auth/login') { return @{code=0;data=@{Credential='fixture'}} }
 if ($Uri -like '*/CheckLoginStatus') { return @{code=0;data=@{isLogin=$${loggedIn};coreReady=$false;loginPhase='waiting_qrcode'}} }
 return @{ok=$true;value=@{readiness=@{text=@{canAttempt=$true}};components=@{scheduler=@{busy=$${busy};active=0;pending=0};speech=@{busy=$false;waiting=0};image=@{busy=$false};storage=@{canReload=$true}}}}
}
function Stop-Process { param($Id,[switch]$Force); Add-Content -LiteralPath '${marker.replaceAll("'", "''")}' -Value $Id }
& {
${source}
} -BootProcessId 100 -WebPort 6099 ${apply ? '-Apply' : ''}
`;
    const file = path.join(temp, 'harness.ps1'); fs.writeFileSync(file, '\ufeff' + harness);
    const result = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8', timeout: 10000, windowsHide: true });
    return { ...result, stopped: fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim().split(/\s+/u).map(Number) : [] };
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}
test('preview never stops processes; apply stops only the confirmed stale tree', () => {
  const preview = run({ apply: false }); assert.equal(preview.status, 0, preview.stderr); assert.deepEqual(preview.stopped, []);
  const applied = run(); assert.equal(applied.status, 0, applied.stderr); assert.deepEqual(applied.stopped, [101, 100], applied.stdout + applied.stderr);
});
for (const [name, options] of Object.entries({ onlineTarget: { onlineTarget: true }, loggedIn: { loggedIn: true }, busy: { busy: true }, foreignChild: { foreignChild: true }, reused: { reused: true } })) {
  test(`refuses ${name} without stopping any process`, () => {
    const result = run(options); assert.equal(result.status, 1, result.stderr); assert.deepEqual(result.stopped, []);
  });
}
