param([switch]$CheckOnly, [switch]$NoUI)
$ErrorActionPreference = 'Stop'
$appDirectory = $PSScriptRoot
$launcherFile = Join-Path $appDirectory 'start-updated-services.ps1'
$projectDirectory = [IO.Path]::GetFullPath((Join-Path $appDirectory '../..'))
$nodePath = Join-Path $projectDirectory 'node/node.exe'
$ingressScript = Join-Path $projectDirectory 'scripts/configure-onebot-ingress.mjs'
$recoveryScript = Join-Path $projectDirectory 'scripts/recover-qq-login.mjs'
$logFile = Join-Path $appDirectory 'logs/friendly-startup.log'
$napcatFile = 'E:\NapCatQQ-Desktop.exe'
if ($CheckOnly) {
    [pscustomobject]@{ LauncherExists=(Test-Path -LiteralPath $launcherFile); QqExists=(Test-Path -LiteralPath $napcatFile); NodeExists=(Test-Path -LiteralPath $nodePath); IngressScriptExists=(Test-Path -LiteralPath $ingressScript); RecoveryScriptExists=(Test-Path -LiteralPath $recoveryScript); SupportsCachedLogin=$true; RepairsCallback=$true; ChecksCallbackAuthentication=$true; StartsProactive=$false; StartsQzone=$false; SendsMessages=$false } | ConvertTo-Json
    exit 0
}
New-Item -ItemType Directory -Path (Split-Path -Parent $logFile) -Force | Out-Null
if (-not $NoUI) { Add-Type -AssemblyName System.Windows.Forms }
function Notice([string]$text) {
    if ($NoUI) { Write-Output $text }
    else { [System.Windows.Forms.MessageBox]::Show($text, '小鲸鱼一键启动') | Out-Null }
}
function Log([string]$text) { Add-Content -LiteralPath $logFile -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $text) -Encoding UTF8 }
$startupMutex = New-Object System.Threading.Mutex($false, 'Local\NimuQDockFriendlyStartup')
$ownsStartup = $false
try {
    try { $ownsStartup = $startupMutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $ownsStartup = $true }
    if (-not $ownsStartup) {
        Notice '正在启动，请稍等，不用重复点击。'
        exit 0
    }
    if (-not (Test-Path -LiteralPath $napcatFile)) { throw '找不到QQ登录程序，请联系维护者检查安装。' }
    $qqDesktop = Get-Process -Name 'NapCatQQ-Desktop' -ErrorAction SilentlyContinue
    if (-not $qqDesktop) {
        # Visible QQ window is needed for scanning and confirming login.
        Start-Process -FilePath $napcatFile -WindowStyle Normal | Out-Null
    }
    foreach ($serviceMode in @('-DshOnly', '-ImagesOnly')) {
        $launchOutput = & powershell -NoProfile -ExecutionPolicy Bypass -File $launcherFile $serviceMode 2>&1
        $launchOutput | ForEach-Object { Log ([string]$_) }
        if ($LASTEXITCODE -ne 0) { throw '启动没有完成，请联系维护者查看启动记录。' }
    }
    $deadline = [DateTime]::UtcNow.AddSeconds(90)
    $isReady = $false
    $recoveryFinished = $false
    $lastRecoveryAt = [DateTime]::MinValue
    $manualLogin = $false
    do {
        $chatReady = $false
        try {
            $statusReply = Invoke-RestMethod -Uri 'http://127.0.0.1:3081/self/api/service-status' -Method Post -ContentType 'application/json' -Body '{}' -TimeoutSec 3
            # Reception configuration may itself need repair. Do not require it
            # to be healthy before allowing the repair command to run.
            $chatReady = $statusReply.ok -eq $true -and
                $statusReply.value.components.chat.state -eq 'ready' -and
                $statusReply.value.components.storage.state -in @('ready', 'loading')
            $isReady = $chatReady -and $statusReply.value.components.transport.readyAccounts -gt 0
        } catch { $isReady = $false }
        if ($chatReady -and -not $isReady -and -not $recoveryFinished -and
                ([DateTime]::UtcNow - $lastRecoveryAt).TotalSeconds -ge 5) {
            $lastRecoveryAt = [DateTime]::UtcNow
            $recoveryOutput = & $nodePath $recoveryScript --recover 2>&1
            $recoveryExit = $LASTEXITCODE
            try { $recovery = (($recoveryOutput | ForEach-Object { [string]$_ }) -join "`n") | ConvertFrom-Json }
            catch { throw 'Cached QQ login returned an invalid result; automatic recovery stopped.' }
            if ($recovery.state -notin @('ready', 'recoverable', 'requested', 'pending', 'manual', 'blocked') -or
                    $recovery.attempted -isnot [bool] -or $recovery.retryable -isnot [bool] -or
                    $recovery.sendsMessages -ne $false -or $recovery.settingsChanged -ne $false) {
                throw 'Cached QQ login result could not be verified; automatic recovery stopped.'
            }
            # Do not log credentials or raw process/API output.
            Log ("LoginRecovery: state={0} attempted={1} retryable={2} exit={3}" -f $recovery.state,$recovery.attempted,$recovery.retryable,$recoveryExit)
            if ($recovery.attempted -or $recovery.state -in @('ready', 'requested')) { $recoveryFinished = $true }
            if ($recovery.state -eq 'manual') { $manualLogin = $true; break }
            if ($recovery.state -eq 'blocked' -or $recoveryExit -notin @(0,2,3)) {
                throw 'Cached QQ login could not verify the configured account or local instance.'
            }
            if (-not $recovery.retryable) { $recoveryFinished = $true }
        }
        if (-not $isReady -and [DateTime]::UtcNow -lt $deadline) { Start-Sleep -Seconds 2 }
    } while (-not $isReady -and [DateTime]::UtcNow -lt $deadline)
    if ($isReady) {
        $ingressOutput = & $nodePath $ingressScript --apply --probe 2>&1
        $callbackReady = $LASTEXITCODE -eq 0
        $ingressOutput | ForEach-Object { Log ([string]$_) }
        if (-not $callbackReady) { throw 'QQ callback configuration or authentication check failed.' }
        $finalStatus = Invoke-RestMethod -Uri 'http://127.0.0.1:3081/self/api/service-status' -Method Post -ContentType 'application/json' -Body '{}' -TimeoutSec 5
        if ($finalStatus.ok -ne $true -or $finalStatus.value.readiness.text.canAttempt -ne $true) {
            throw 'Callback probe passed, but final text readiness check failed.'
        }
        $imagesReady = $false
        try { $imagesReady = (Invoke-RestMethod -Uri 'http://127.0.0.1:9528/health' -TimeoutSec 3).ok -eq $true } catch { }
        Log "Result: text=True callback=True images=$imagesReady"
        $notice = '聊天程序、QQ登录和消息接收校验已通过。现在可以在QQ私聊小鲸鱼。首次真实回复仍以QQ收到为准。'
        if (-not $imagesReady) { $notice += ' 图片服务暂未就绪，不影响文字聊天。' }
        Notice $notice
        exit 0
    }
    if ($manualLogin) {
        Notice "缓存登录需要你确认。请到QQ窗口使用项目绑定的账号扫码或完成手机确认，再双击本快捷方式检查。诊断记录：$logFile"
    } else {
        Notice "QQ或聊天尚未就绪。若已出现扫码或手机确认，请在QQ窗口完成后再双击本快捷方式检查。诊断记录：$logFile"
    }
    exit 2
} catch {
    Log ('ERROR: ' + $_.Exception.Message)
    Notice "本次启动检查未通过，不能确认可以聊天。诊断记录：$logFile"
    exit 1
} finally {
    if ($ownsStartup) { $startupMutex.ReleaseMutex() }
    $startupMutex.Dispose()
}
