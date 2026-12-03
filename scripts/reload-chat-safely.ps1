param([switch]$CheckOnly, [switch]$ImagesOnly)
$ErrorActionPreference = 'Stop'
$rootDirectory = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$appDirectory = Join-Path $rootDirectory 'companion/app'
$entry = [IO.Path]::GetFullPath((Join-Path $rootDirectory 'companion/dsh-app/node_modules/@deepseek-ai/dsh/lib/bin.js'))
if ($ImagesOnly) { $entry = Join-Path $appDirectory 'selfie.mjs' }
$nodePath = Join-Path $rootDirectory 'node/node.exe'
$mutex = New-Object System.Threading.Mutex($false, 'Local\NimuQDockFriendlyStartup')
$owned = $false
function Api([string]$name) {
    $r = Invoke-RestMethod -Uri ('http://127.0.0.1:3081/self/api/' + $name) -Method Post -ContentType 'application/json' -Body '{}' -TimeoutSec 6
    if ($r.ok -ne $true) { throw "Cannot read $name" }
    return $r.value
}
function Assert-Idle {
    $scheduler = Api 'chat-scheduler-status'
    $storage = Api 'chat-storage-status'
    $voice = Api 'voice-status'
    $recognition = Api 'recognition-status'
    $images = Invoke-RestMethod -Uri 'http://127.0.0.1:9528/health' -TimeoutSec 6
    if ($scheduler.active -ne 0 -or $scheduler.pending -ne 0 -or $scheduler.busyAgents -ne 0) { throw 'Chat is busy; retry after the reply completes.' }
    if ($voice.queue.active -ne $false -or $voice.queue.waiting -ne 0 -or $recognition.active -ne 0) { throw 'Audio is busy; retry after it finishes.' }
    if ($images.ok -ne $true -or $images.imageGeneration.busy -ne $false -or $images.taskRecovery.activeJobs -ne 0) { throw 'Images are busy or unverified.' }
    foreach ($name in @('primary', 'mirror')) {
        $channel = $storage.$name
        $allowed = if ($name -eq 'primary') { @('idle', 'saved') } else { @('idle', 'saved', 'disabled') }
        if ($null -eq $channel -or $channel.pending -ne 0 -or $channel.state -notin $allowed) { throw "Storage is not safe to reload: $name" }
    }
}
try {
    try { $owned = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owned = $true }
    if (-not $owned) { throw 'Startup or reload is already running.' }
    & $nodePath (Join-Path $appDirectory 'maintain-chat-patch.mjs') check
    if ($LASTEXITCODE -ne 0) { throw 'Apply and validate the chat patch before reload.' }
    Assert-Idle
    $pattern = '^\s*(?:"[^"]*node\.exe"|\S*node\.exe)\s+"?' + [regex]::Escape($entry) + '"?\s+web\s+--port\s+3081(?:\s|$)'
    if ($ImagesOnly) { $pattern = '^\s*(?:"[^"]*node\.exe"|\S*node\.exe)\s+"?' + [regex]::Escape($entry) + '"?\s*$' }
    $targets = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -imatch $pattern })
    if ($targets.Count -ne 1) { throw 'Expected exactly one known chat process; nothing stopped.' }
    if ($CheckOnly) { Write-Output 'CHECK ONLY: patch current; chat, storage and media idle; exact process identified. No restart.'; exit 0 }
    $backupDirectory = Join-Path $appDirectory ('backup/reload-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
    New-Item -ItemType Directory -Path $backupDirectory -Force | Out-Null
    $logNames = if ($ImagesOnly) { @('selfie.out.log', 'selfie.err.log') } else { @('dsh.out.log', 'dsh.err.log') }
    foreach ($name in $logNames) {
        $file = Join-Path $appDirectory ('logs/' + $name)
        if (Test-Path -LiteralPath $file) { Copy-Item -LiteralPath $file -Destination $backupDirectory }
    }
    # Recheck immediately before stopping; never reuse an unchecked PID.
    Assert-Idle
    $target = $targets[0]
    $current = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $target.ProcessId)
    if (-not $current -or $current.CreationDate -ne $target.CreationDate -or $current.CommandLine -cne $target.CommandLine) { throw 'Chat process identity changed.' }
    Stop-Process -Id $target.ProcessId -ErrorAction Stop
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    while (Get-Process -Id $target.ProcessId -ErrorAction SilentlyContinue) {
        if ([DateTime]::UtcNow -ge $deadline) { throw 'Old chat process did not exit; no duplicate launched.' }
        Start-Sleep -Milliseconds 200
    }
    if ($ImagesOnly) { & (Join-Path $appDirectory 'start-updated-services.ps1') -ImagesOnly }
    else { & (Join-Path $appDirectory 'start-updated-services.ps1') -DshOnly }
    if ($LASTEXITCODE -ne 0) { throw 'Chat relaunch failed; inspect service logs.' }
    $deadline = [DateTime]::UtcNow.AddSeconds(120)
    $ready = $false
    do {
        try {
            $ready = if ($ImagesOnly) { (Invoke-RestMethod -Uri 'http://127.0.0.1:9528/health' -TimeoutSec 6).ok -eq $true }
                else {
                    $loaded = Api 'service-status'
                    $loaded.schemaVersion -eq 1 -and $loaded.components.scheduler.state -eq 'ready' -and
                        $loaded.components.storage.state -in @('ready', 'loading')
                }
        } catch { }
        if (-not $ready) { Start-Sleep -Milliseconds 500 }
    } while (-not $ready -and [DateTime]::UtcNow -lt $deadline)
    if (-not $ready) { throw 'Chat relaunched but readiness unconfirmed; inspect service logs.' }
    Write-Output ('Reloaded selected service: ' + $(if ($ImagesOnly) { 'images' } else { 'chat' }) + '. QQ and other services kept. Logs: ' + $backupDirectory)
    if (-not $ImagesOnly -and $loaded.readiness.text.canAttempt -ne $true) { Write-Output 'Chat loaded, but QQ transport is not ready. Check QQ login; reload success does not mean QQ is online.' }
} catch {
    Write-Error $_.Exception.Message
    exit 1
} finally {
    if ($owned) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
