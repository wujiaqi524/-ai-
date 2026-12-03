# dsh-companion launcher: QQ companion bot (DSH + dsh-self + NapCat)
# ASCII-only on purpose: Windows PowerShell 5.1 misreads UTF-8 without BOM.
# Run via WMI / shortcut so it survives terminal and harness session restarts.

$ErrorActionPreference = 'Continue'
$dshHome  = 'E:\NimuQDock-dsh\companion\dsh-home'
$node     = 'E:\node.exe'
$dshCli   = 'E:\NimuQDock-dsh\companion\dsh-app\node_modules\@deepseek-ai\dsh\lib\bin.js'
$credFile = 'E:\NimuQDock-dsh\.dsh\.credentials.yaml'
$logDir   = 'E:\NimuQDock-dsh\companion\app\logs'
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$logFile = Join-Path $logDir 'launcher.log'

function Log($msg) {
    $line = "{0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
    Add-Content -Path $logFile -Value $line -Encoding UTF8
}

# 1) API key: read from the old portable DSH credential store, never hard-coded here.
$key = ''
if (Test-Path $credFile) {
    $m = Select-String -Path $credFile -Pattern 'DEEPSEEK_API_KEY:\s*(\S+)' -ErrorAction SilentlyContinue
    if ($m) { $key = $m.Matches[0].Groups[1].Value }
}
if (-not $key) { Log 'WARN: DEEPSEEK_API_KEY not found; model calls will fail' }
else { Log ("API key loaded (len={0})" -f $key.Length) }

$env:DEEPSEEK_API_KEY  = $key
$env:DSH_SELF_QQ_ALLOW = '905475544'   # private-chat allowlist (plugin patch)
$env:DSH_SELF_BURST_MS = '1200'        # multi-message debounce window ms (plugin patch)
$env:DSH_HOME          = $dshHome
$env:TEMP = 'E:\NimuQDock-dsh\companion\app\work'
$env:TMP = $env:TEMP
$env:PYTHONPYCACHEPREFIX = 'E:\NimuQDock-dsh\companion\app\work\pycache'

# 2) NapCat (QQ protocol side)
if (-not (Get-Process -Name 'NapCatQQ-Desktop' -ErrorAction SilentlyContinue)) {
    Log 'starting NapCat'
    Start-Process -FilePath 'E:\NapCatQQ-Desktop.exe'
} else { Log 'NapCat already running' }

# 3) DSH web host on 3081
$listening = Get-NetTCPConnection -State Listen -LocalPort 3081 -ErrorAction SilentlyContinue
if (-not $listening) {
    & $node (Join-Path $PSScriptRoot 'maintain-chat-patch.mjs') check
    if ($LASTEXITCODE -ne 0) { throw 'Chat patch check failed. Restore the patch before starting DSH.' }
    Log 'starting DSH web on 3081'
    $args = @($dshCli, 'web', '--port', '3081', '--host', '127.0.0.1', '--no-open')
    Start-Process -FilePath $node -ArgumentList $args -WorkingDirectory $dshHome -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logDir 'dsh.out.log') `
        -RedirectStandardError  (Join-Path $logDir 'dsh.err.log')
} else { Log 'DSH 3081 already listening' }

# 4) proactive pusher (idle -> agent opens a topic -> QQ)
$proactive = Join-Path 'E:\NimuQDock-dsh\companion\app' 'proactive.mjs'
$running = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*proactive.mjs*' }
if (-not $running) {
    Log 'starting proactive pusher'
    Start-Process -FilePath $node -ArgumentList $proactive `
        -WorkingDirectory 'E:\NimuQDock-dsh\companion\app' -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logDir 'proactive.out.log') `
        -RedirectStandardError  (Join-Path $logDir 'proactive.err.log')
} else { Log 'proactive already running' }

# 5) QZone sayings (agent writes + generates its own picture -> posts directly)
$qzone = Join-Path 'E:\NimuQDock-dsh\companion\app' 'qzone.mjs'
$qzRunning = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*qzone.mjs*' }
if (-not $qzRunning) {
    Log 'starting qzone poster'
    Start-Process -FilePath $node -ArgumentList $qzone `
        -WorkingDirectory 'E:\NimuQDock-dsh\companion\app' -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logDir 'qzone.out.log') `
        -RedirectStandardError  (Join-Path $logDir 'qzone.err.log')
} else { Log 'qzone already running' }

# 6) selfie service (generate her own portrait -> QQ)
$selfie = Join-Path 'E:\NimuQDock-dsh\companion\app' 'selfie.mjs'
$selfieUp = Get-NetTCPConnection -State Listen -LocalPort 9528 -ErrorAction SilentlyContinue
if (-not $selfieUp) {
    Log 'starting selfie service'
    Start-Process -FilePath $node -ArgumentList $selfie `
        -WorkingDirectory 'E:\NimuQDock-dsh\companion\app' -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logDir 'selfie.out.log') `
        -RedirectStandardError  (Join-Path $logDir 'selfie.err.log')
} else { Log 'selfie service already running' }

# 7) memory summarizer (nightly: chat -> few facts -> persona tail)
$memory = Join-Path 'E:\NimuQDock-dsh\companion\app' 'memory.mjs'
$memRunning = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*memory.mjs*' }
if (-not $memRunning) {
    Log 'starting memory summarizer'
    Start-Process -FilePath $node -ArgumentList $memory `
        -WorkingDirectory 'E:\NimuQDock-dsh\companion\app' -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logDir 'memory.out.log') `
        -RedirectStandardError  (Join-Path $logDir 'memory.err.log')
} else { Log 'memory summarizer already running' }

# 8) desktop pet removed on purpose: the pet is now a standalone app and must NOT
#    be started together with the bot. Launch it from its own shortcut instead.

# Resume the isolated local image setup only while it is unfinished.
# The setup validates hashes and a local preview. It never sends QQ messages.
$imageRoot = 'E:\NimuQDock-dsh\companion\app\image-engine'
$imagePython = 'E:\Anaconda\python.exe'
$imageRunning = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -eq 'python.exe' -and $_.CommandLine -like '*image-engine\setup.py*' }
if ((Test-Path -LiteralPath (Join-Path $imageRoot 'setup.py')) -and
    (Test-Path -LiteralPath $imagePython) -and
    -not (Test-Path -LiteralPath (Join-Path $imageRoot 'ready.json')) -and -not $imageRunning) {
    Log 'resuming local image setup (no QQ sends)'
    Start-Process -FilePath $imagePython -ArgumentList @('-u', (Join-Path $imageRoot 'setup.py')) `
        -WorkingDirectory $imageRoot -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $imageRoot 'setup.out.log') `
        -RedirectStandardError (Join-Path $imageRoot 'setup.err.log')
}

Start-Sleep -Seconds 30
$p3081 = (Get-NetTCPConnection -State Listen -LocalPort 3081 -ErrorAction SilentlyContinue | Measure-Object).Count
$p3000 = (Get-NetTCPConnection -State Listen -LocalPort 3000 -ErrorAction SilentlyContinue | Measure-Object).Count
$p9527 = (Get-NetTCPConnection -State Listen -LocalPort 9527 -ErrorAction SilentlyContinue | Measure-Object).Count
Log ("state: dsh3081={0} napcat3000={1} qqcall9527={2}" -f $p3081, $p3000, $p9527)
