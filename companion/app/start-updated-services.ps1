param([switch]$CheckOnly, [switch]$ImagesOnly, [switch]$DshOnly)
# Only the four updated companion services. No QQ, memory, or download launch.
$ErrorActionPreference = 'Stop'
$app = $PSScriptRoot
$rootDirectory = [IO.Path]::GetFullPath((Join-Path $app '../..'))
$nodePath = [IO.Path]::GetFullPath((Join-Path $rootDirectory 'node/node.exe'))
$dshHomePath = [IO.Path]::GetFullPath((Join-Path $rootDirectory 'companion/dsh-home'))
$dshEntry = [IO.Path]::GetFullPath((Join-Path $rootDirectory 'companion/dsh-app/node_modules/@deepseek-ai/dsh/lib/bin.js'))
$serviceEntries = @(
    @{ Name='DSH'; Entry=$dshEntry; Args=@($dshEntry,'web','--port','3081','--host','127.0.0.1','--no-open'); Directory=$dshHomePath; Log='dsh' },
    @{ Name='Images'; Entry=(Join-Path $app 'selfie.mjs'); Args=@((Join-Path $app 'selfie.mjs')); Directory=$app; Log='selfie' },
    @{ Name='Proactive'; Entry=(Join-Path $app 'proactive.mjs'); Args=@((Join-Path $app 'proactive.mjs')); Directory=$app; Log='proactive' },
    @{ Name='Qzone'; Entry=(Join-Path $app 'qzone.mjs'); Args=@((Join-Path $app 'qzone.mjs')); Directory=$app; Log='qzone' }
)
if ($ImagesOnly -and $DshOnly) { throw 'Choose only one service selection mode.' }
if ($ImagesOnly) { $serviceEntries = @($serviceEntries | Where-Object { $_.Name -eq 'Images' }) }
if ($DshOnly) { $serviceEntries = @($serviceEntries | Where-Object { $_.Name -eq 'DSH' }) }
if ($CheckOnly) {
    $serviceEntries | ForEach-Object { [pscustomobject]@{ Name = $_.Name; Entry = $_.Entry } } | Format-Table -AutoSize
    Write-Output 'CHECK ONLY: no files changed and no processes started.'
    exit 0
}
if (-not $ImagesOnly) {
    & $nodePath (Join-Path $app 'maintain-chat-patch.mjs') check
    if ($LASTEXITCODE -ne 0) { throw 'Chat patch check failed. Restore the patch before starting services.' }
}
$credentialPath = Join-Path $rootDirectory '.dsh/.credentials.yaml'
$credentialMatch = Select-String -LiteralPath $credentialPath -Pattern 'DEEPSEEK_API_KEY:\s*(\S+)' -ErrorAction Stop
if (-not $credentialMatch) { throw 'Model credential unavailable. Nothing started.' }
$env:DEEPSEEK_API_KEY = $credentialMatch.Matches[0].Groups[1].Value
$env:DSH_SELF_QQ_ALLOW = '905475544'
$env:DSH_SELF_BURST_MS = '1200'
$env:DSH_HOME = $dshHomePath
$env:TEMP = Join-Path $app 'work'
$env:TMP = $env:TEMP
$env:PYTHONPYCACHEPREFIX = Join-Path $app 'work\pycache'
foreach ($service in $serviceEntries) {
    $processes = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'")
    # Accept legacy node locations, but match the exact service entry.
    $entryPattern = '^\s*(?:"[^"]*node\.exe"|\S*node\.exe)\s+"?' + [regex]::Escape($service.Entry) + '"?(?:\s|$)'
    $running = @($processes | Where-Object { $_.CommandLine -imatch $entryPattern })
    if ($running.Count) { Write-Output ($service.Name + ' already running; kept.'); continue }
    if ($service.Name -eq 'DSH' -and (Get-NetTCPConnection -State Listen -LocalPort 3081 -ErrorAction SilentlyContinue)) { throw 'Port 3081 belongs to another process; not started.' }
    if ($service.Name -eq 'Images' -and (Get-NetTCPConnection -State Listen -LocalPort 9528 -ErrorAction SilentlyContinue)) { throw 'Port 9528 belongs to another process; not started.' }
    Start-Process -FilePath $nodePath -ArgumentList $service.Args -WorkingDirectory $service.Directory -WindowStyle Hidden -RedirectStandardOutput (Join-Path $app ('logs\' + $service.Log + '.out.log')) -RedirectStandardError (Join-Path $app ('logs\' + $service.Log + '.err.log')) | Out-Null
    Write-Output ('Started ' + $service.Name)
}
Write-Output 'Selected services launched. Ask Codex to check readiness.'
