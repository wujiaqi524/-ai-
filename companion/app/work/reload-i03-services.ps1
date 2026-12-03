$ErrorActionPreference = 'Stop'
$nodeExe = 'E:\node.exe'
$projectRoot = 'E:\NimuQDock-dsh'
$evidenceRoot = Join-Path $projectRoot 'docs\review-20261129\i-03'
$services = @(
    @{ Port=3081; Entry='E:\NimuQDock-dsh\companion\dsh-app\node_modules\@deepseek-ai\dsh\lib\bin.js'; Mode='-DshOnly' },
    @{ Port=9528; Entry='E:\NimuQDock-dsh\companion\app\selfie.mjs'; Mode='-ImagesOnly' }
)
$verifiedProcesses = @()
foreach ($service in $services) {
    $owners = @(Get-NetTCPConnection -State Listen -LocalPort $service.Port | Select-Object -ExpandProperty OwningProcess -Unique)
    if ($owners.Count -ne 1) { throw 'Expected exactly one service owner' }
    $process = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $owners[0])
    $pattern = '^\s*"?' + [regex]::Escape($nodeExe) + '"?\s+"?' + [regex]::Escape($service.Entry) + '"?(?:\s|$)'
    if ($process.ExecutablePath -ine $nodeExe -or $process.CommandLine -inotmatch $pattern) { throw 'Unexpected service process; kept' }
    $verifiedProcesses += @{ Id=$process.ProcessId; Entry=$service.Entry; CommandLine=$process.CommandLine; Mode=$service.Mode }
}
& $nodeExe (Join-Path $projectRoot 'companion\app\work\guard-voice-latency-reload.mjs')
if ($LASTEXITCODE -ne 0) { throw 'Reload guard refused; nothing stopped' }
Copy-Item -LiteralPath (Join-Path $projectRoot 'docs\review-20261129\voice-latency\reload-guard.json') -Destination (Join-Path $evidenceRoot 'reload-guard.json')
$health = Invoke-RestMethod -Uri 'http://127.0.0.1:9528/health' -TimeoutSec 10
if (-not $health.ok -or $null -eq $health.taskRecovery.activeJobs -or $health.taskRecovery.activeJobs -ne 0) { throw 'Image jobs are not confirmed idle; nothing stopped' }
foreach ($verified in $verifiedProcesses) {
    $current = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $verified.Id)
    if ($null -eq $current -or $current.ExecutablePath -ine $nodeExe -or $current.CommandLine -cne $verified.CommandLine) { throw 'Service changed after verification; aborting' }
    Stop-Process -Id $verified.Id
    $currentProcess = Get-Process -Id $verified.Id -ErrorAction SilentlyContinue
    if ($currentProcess) { $currentProcess.WaitForExit(5000) | Out-Null }
    if (Get-Process -Id $verified.Id -ErrorAction SilentlyContinue) { throw 'Service has not stopped; aborting' }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $projectRoot 'companion\app\start-updated-services.ps1') $verified.Mode
    if ($LASTEXITCODE -ne 0) { throw 'Service restart failed' }
}
[pscustomobject]@{ CheckedAt=[DateTime]::UtcNow.ToString('o'); StoppedOnlyDshAndImage=$true; ImageJobsIdle=$true; QqRestarted=$false; NewBackgroundServices=$false; QqSends=0 } |
    ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidenceRoot 'reload-process.json') -Encoding UTF8
Write-Output 'Reloaded only the two verified idle services.'
