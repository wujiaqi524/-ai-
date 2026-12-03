param([Parameter(Mandatory=$true)][int]$BootProcessId, [Parameter(Mandatory=$true)][int]$WebPort, [switch]$Apply)
$ErrorActionPreference = 'Stop'
$componentRoot = 'C:\ProgramData\NapCatQQ Desktop\components'
$bootPath = Join-Path $componentRoot 'NapCatQQ\NapCatWinBootMain.exe'
$processes = @(Get-CimInstance Win32_Process)
$boot = @($processes | Where-Object ProcessId -eq $BootProcessId)
if ($boot.Count -ne 1 -or $boot[0].ExecutablePath -ne $bootPath) { throw 'Exact NapCat boot identity required.' }
$tree = @($boot[0])
do {
    $children = @($processes | Where-Object { $_.ParentProcessId -in $tree.ProcessId -and $_.ProcessId -notin $tree.ProcessId })
    $tree += $children
} while ($children.Count)
foreach ($entry in $tree) {
    if ($entry.ProcessId -eq $BootProcessId) { continue }
    if ($entry.ParentProcessId -eq $BootProcessId -and $entry.Name -eq 'conhost.exe' -and $entry.ExecutablePath -eq (Join-Path $env:SystemRoot 'System32\conhost.exe')) { continue }
    if ($entry.Name -ne 'QQ.exe' -or -not $entry.ExecutablePath.StartsWith($componentRoot + '\QQ\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Unexpected child; refusing process cleanup.' }
}
$listeners = @(Get-NetTCPConnection -State Listen)
$api = @($listeners | Where-Object LocalPort -eq 3000)
if (-not $api.Count -or @($api | Where-Object OwningProcess -in $tree.ProcessId).Count) { throw 'Online API is missing or belongs to target tree.' }
$web = @($listeners | Where-Object LocalPort -eq $WebPort)
if ($web.Count -ne 1 -or $web[0].OwningProcess -notin $tree.ProcessId) { throw 'Login WebUI does not belong exclusively to target tree.' }
$cfg = Get-Content -LiteralPath (Join-Path $componentRoot 'NapCatQQ\config\webui.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($cfg.enable2FA) { throw 'Interactive authentication required.' }
$sha = [Security.Cryptography.SHA256]::Create()
try { $hash = ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($cfg.token + '.napcat')))).Replace('-','').ToLowerInvariant() } finally { $sha.Dispose() }
$base = 'http://127.0.0.1:' + $WebPort + '/api'
$auth = Invoke-RestMethod -Uri ($base + '/auth/login') -Method Post -ContentType 'application/json' -Body (@{hash=$hash} | ConvertTo-Json) -TimeoutSec 5
if ($auth.code -ne 0 -or -not $auth.data.Credential) { throw 'Login WebUI authentication failed.' }
$status = Invoke-RestMethod -Uri ($base + '/QQLogin/CheckLoginStatus') -Method Post -ContentType 'application/json' -Body '{}' -Headers @{Authorization=('Bearer ' + $auth.data.Credential)} -TimeoutSec 5
if ($status.code -ne 0 -or $status.data.isLogin -ne $false -or $status.data.coreReady -ne $false -or $status.data.loginPhase -ne 'waiting_qrcode') { throw 'Target is not a confirmed unused QR login instance.' }
$runtime = Invoke-RestMethod -Uri 'http://127.0.0.1:3081/self/api/service-status' -Method Post -ContentType 'application/json' -Body '{}' -TimeoutSec 5
$c = $runtime.value.components
if ($runtime.ok -ne $true -or $runtime.value.readiness.text.canAttempt -ne $true -or $c.scheduler.busy -ne $false -or $c.scheduler.active -ne 0 -or $c.scheduler.pending -ne 0 -or $c.speech.busy -ne $false -or $c.speech.waiting -ne 0 -or $c.image.busy -ne $false -or $c.storage.canReload -ne $true) { throw 'Online service is not ready and idle.' }
$report = [ordered]@{checkedAt=(Get-Date).ToString('o'); mode=$(if($Apply){'apply'}else{'preview'}); targetIds=@($tree.ProcessId); onlineApiPreserved=$true; stalePhase=$status.data.loginPhase; stopped=@()}
if ($Apply) {
    # Recheck every exact process identity and API owner immediately before stop.
    foreach ($entry in @($tree | Sort-Object @{Expression={if($_.ProcessId -eq $BootProcessId){0}elseif($_.ParentProcessId -eq $BootProcessId){1}else{2}}} -Descending)) {
        $current = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $entry.ProcessId)
        if (-not $current) { continue }
        if ($current.ExecutablePath -ne $entry.ExecutablePath -or $current.CreationDate -ne $entry.CreationDate) { throw 'Process identity changed; stopped.' }
        $currentApi = @(Get-NetTCPConnection -State Listen -LocalPort 3000)
        if (-not $currentApi.Count -or @($currentApi | Where-Object OwningProcess -in $tree.ProcessId).Count) { throw 'API ownership changed; stopped.' }
        Stop-Process -Id $entry.ProcessId -Force
        $report.stopped += $entry.ProcessId
    }
}
$report | ConvertTo-Json -Depth 4
