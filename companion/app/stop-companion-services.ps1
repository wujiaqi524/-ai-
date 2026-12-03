param([switch]$CheckOnly, [switch]$DshOnly, [switch]$ChatOnly, [switch]$CompanionOnly, [switch]$ImagesOnly)

# User-run helper. ASCII only for Windows PowerShell 5.1.
$ErrorActionPreference = 'Stop'
$app = 'E:\NimuQDock-dsh\companion\app'
$nodePath = 'E:\node.exe'
$entries = @(
    @{ Name = 'DSH'; Entry = 'E:\NimuQDock-dsh\companion\dsh-app\node_modules\@deepseek-ai\dsh\lib\bin.js'; Arguments = 'web --port 3081 --host 127.0.0.1 --no-open' },
    @{ Name = 'Qzone'; Entry = 'E:\NimuQDock-dsh\companion\app\qzone.mjs'; Arguments = '' },
    @{ Name = 'Images'; Entry = 'E:\NimuQDock-dsh\companion\app\selfie.mjs'; Arguments = '' }
)
if ($ImagesOnly -and ($DshOnly -or $ChatOnly -or $CompanionOnly)) { throw 'Choose only one service selection mode.' }
if ($ImagesOnly) { $entries = @($entries | Where-Object { $_.Name -eq 'Images' }) }
if ($DshOnly) { $entries = @($entries | Where-Object { $_.Name -eq 'DSH' }) }
if ($ChatOnly) {
    if ($DshOnly) { throw 'Choose only one service selection mode.' }
    $entries = @($entries | Where-Object { $_.Name -eq 'DSH' }) + @(
        @{ Name = 'Proactive'; Entry = 'E:\NimuQDock-dsh\companion\app\proactive.mjs'; Arguments = '' }
    )
}
if ($CompanionOnly) {
    if ($DshOnly -or $ChatOnly) { throw 'Choose only one service selection mode.' }
    $entries += @{ Name = 'Proactive'; Entry = 'E:\NimuQDock-dsh\companion\app\proactive.mjs'; Arguments = '' }
}

function Find-Targets {
    $processes = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'")
    foreach ($entry in $entries) {
        $pattern = '^\s*"?' + [regex]::Escape($nodePath) + '"?\s+"?' + [regex]::Escape($entry.Entry) + '"?'
        if ($entry.Arguments) {
            $pattern += '\s+' + [regex]::Escape($entry.Arguments)
        }
        $pattern += '\s*$'
        $matchesFound = @($processes | Where-Object {
            $_.ExecutablePath -ieq $nodePath -and $_.CommandLine -imatch $pattern
        })
        if ($matchesFound.Count -gt 1) {
            throw ('Multiple matching processes for ' + $entry.Name + '. Nothing stopped.')
        }
        foreach ($process in $matchesFound) {
            [pscustomobject]@{
                Service = $entry.Name
                ProcessId = $process.ProcessId
                CreationDate = $process.CreationDate
                CommandLine = $process.CommandLine
            }
        }
    }
}

try {
    $targets = @(Find-Targets)
    Write-Host 'Selected services are listed below. QQ and other services are kept.'
    $targets | Select-Object Service, ProcessId | Format-Table -AutoSize | Out-Host
    if ($CheckOnly) {
        Write-Host 'CHECK ONLY: no files changed and no processes stopped.'
        exit 0
    }
    if (-not $targets.Count) {
        Write-Host 'These services are already stopped. Run start-companion.bat.'
        exit 0
    }
    Write-Host 'Wait until the current reply and image work have finished.'
    $null = Read-Host 'Press ENTER to stop these services, or close this window to cancel'

    # Abort if a real image render is still active. Never stop the renderer.
    $renderers = @(Get-CimInstance Win32_Process | Where-Object {
        $_.Name -eq 'sd-cli.exe' -and $_.ExecutablePath -like 'E:\NimuQDock-dsh\companion\app\image-engine\*'
    })
    if ($renderers.Count) { throw 'Image generation is still running. Wait and try again.' }

    # Read only message metadata. Never print chat text or modify histories.
    if ($targets.Service -contains 'DSH') {
        foreach ($uid in @('905475544', '3334959535', '2658553103')) {
            $body = @{ agentId = ('qq:' + $uid) } | ConvertTo-Json -Compress
            $history = Invoke-RestMethod -Uri 'http://127.0.0.1:3081/self/api/chat-history' -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 10
            if (-not $history.ok) { throw 'Cannot verify chat state. Nothing stopped.' }
            $messages = @($history.value.messages)
            if ($messages.Count -and $messages[-1].role -ne 'assistant') {
                throw 'A chat reply may still be pending. Wait and try again.'
            }
        }
    }

    # Refresh identities after the interactive wait; never reuse stale PIDs.
    $targets = @(Find-Targets)
    $backup = Join-Path (Join-Path $app 'backup') ('manual-stop-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
    New-Item -ItemType Directory -Path $backup | Out-Null
    foreach ($name in @('dsh.out.log', 'dsh.err.log', 'qzone.out.log', 'qzone.err.log', 'qzone.log', 'selfie.out.log', 'selfie.err.log', 'selfie.log', 'proactive.out.log', 'proactive.err.log', 'proactive.log', 'launcher.log')) {
        $source = Join-Path (Join-Path $app 'logs') $name
        if (Test-Path -LiteralPath $source) {
            Copy-Item -LiteralPath $source -Destination $backup
        }
    }
    $targets | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath (Join-Path $backup 'processes-before.json') -Encoding UTF8
    Write-Host ('Logs backed up to: ' + $backup)

    foreach ($target in $targets) {
        $current = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $target.ProcessId)
        if (-not $current) { continue }
        if ($current.CreationDate -ne $target.CreationDate -or $current.CommandLine -cne $target.CommandLine -or $current.ExecutablePath -ine $nodePath) {
            throw ('Process identity changed for ' + $target.Service + '. It was not stopped.')
        }
        Stop-Process -Id $target.ProcessId -ErrorAction Stop
        Write-Host ('Stopped: ' + $target.Service)
    }
    Write-Host 'DONE. Now double-click start-companion.bat in this same folder.'
    exit 0
} catch {
    Write-Host ('STOPPED WITH ERROR: ' + $_.Exception.Message) -ForegroundColor Red
    Write-Host 'Some services may remain running. Do not end other processes.'
    Write-Host 'Tell Codex the error shown here.'
    exit 1
}
