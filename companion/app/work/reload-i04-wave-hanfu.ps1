$ErrorActionPreference = 'Stop'
$nodeExe = 'E:\node.exe'
$entry = 'E:\NimuQDock-dsh\companion\app\selfie.mjs'
$evidenceRoot = 'E:\NimuQDock-dsh\docs\review-20261129\i-04-wave-hanfu'
$owners = @(Get-NetTCPConnection -State Listen -LocalPort 9528 | Select-Object -ExpandProperty OwningProcess -Unique)
if ($owners.Count -ne 1) { throw 'Expected one image service owner' }
$process = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $owners[0])
$pattern = '^\s*"?' + [regex]::Escape($nodeExe) + '"?\s+"?' + [regex]::Escape($entry) + '"?(?:\s|$)'
if ($process.ExecutablePath -ine $nodeExe -or $process.CommandLine -inotmatch $pattern) { throw 'Unexpected image service; kept' }
& $nodeExe 'E:\NimuQDock-dsh\companion\app\work\guard-voice-latency-reload.mjs'
if ($LASTEXITCODE -ne 0) { throw 'Reload guard refused; nothing stopped' }
Copy-Item -LiteralPath 'E:\NimuQDock-dsh\docs\review-20261129\voice-latency\reload-guard.json' -Destination (Join-Path $evidenceRoot 'reload-guard.json')
$health = Invoke-RestMethod -Uri 'http://127.0.0.1:9528/health' -TimeoutSec 10
if (-not $health.ok -or $null -eq $health.taskRecovery.activeJobs -or $health.taskRecovery.activeJobs -ne 0) { throw 'Image tasks not confirmed idle' }
$current = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $process.ProcessId)
if ($current.CommandLine -cne $process.CommandLine -or $current.ExecutablePath -ine $nodeExe) { throw 'Process changed; aborting' }
Stop-Process -Id $process.ProcessId
$remaining = Get-Process -Id $process.ProcessId -ErrorAction SilentlyContinue
if ($remaining) { $remaining.WaitForExit(5000) | Out-Null }
if (Get-Process -Id $process.ProcessId -ErrorAction SilentlyContinue) { throw 'Image worker did not stop' }
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'E:\NimuQDock-dsh\companion\app\start-updated-services.ps1' -ImagesOnly
if ($LASTEXITCODE -ne 0) { throw 'Image service did not start' }
[pscustomobject]@{CheckedAt=[DateTime]::UtcNow.ToString('o');OnlyImagesReloaded=$true;DshRestarted=$false;QqRestarted=$false;NewBackgroundServices=$false;ImageJobsIdle=$true;QqSends=0} |
    ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidenceRoot 'reload-process.json') -Encoding UTF8
Write-Output 'Only the verified idle image worker was reloaded.'
