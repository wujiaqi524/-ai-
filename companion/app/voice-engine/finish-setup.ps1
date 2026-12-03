$ErrorActionPreference = 'Stop'
$voiceRoot = $PSScriptRoot
$voicePython = Join-Path $voiceRoot 'env/python.exe'
$env:PIP_CACHE_DIR = Join-Path $voiceRoot 'cache/pip'
$env:HF_HOME = Join-Path $voiceRoot 'cache'
$env:PYTHONIOENCODING = 'utf-8'
$env:GRADIO_ANALYTICS_ENABLED = 'False'
$env:TEMP = Join-Path $voiceRoot 'cache/tmp'
$env:TMP = $env:TEMP
New-Item -ItemType Directory -Path $env:TEMP -Force | Out-Null
Set-Location -LiteralPath $voiceRoot
$script:voiceStage = 'starting'
$script:voiceStepLog = ''
New-Item -ItemType Directory -Path (Join-Path $voiceRoot 'logs') -Force | Out-Null

function Set-VoiceStage($stage, $detail = '') {
    $state = @{ stage = $stage; detail = $detail; updatedAt = (Get-Date).ToString('o'); qqConnected = $false }
    if ($stage -eq 'failed') { $state.failedStage = $script:voiceStage }
    else { $script:voiceStage = $stage }
    if ($script:voiceStepLog) { $state.log = $script:voiceStepLog }
    foreach ($folder in @('models', 'cache/wheels')) {
        $location = Join-Path $voiceRoot $folder
        if (Test-Path -LiteralPath $location) {
            $bytes = (Get-ChildItem -LiteralPath $location -Recurse -File | Where-Object { $_.Name -notlike '*.assembled.part' -and $_.Name -ne 'state.json' } | Measure-Object Length -Sum).Sum
            $state[$folder.Replace('/', '-') + '-downloadedBytes'] = [long]$bytes
        }
    }
    $state | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $voiceRoot 'setup-status.json') -Encoding UTF8
    Write-Output ((Get-Date).ToString('s') + ' ' + $stage + ' ' + $detail)
}

function Invoke-VoicePython([string[]]$Arguments) {
    $script:voiceStepLog = Join-Path $voiceRoot ('logs/step-' + $script:voiceStage + '-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + '.log')
    $voiceOldPreference = $ErrorActionPreference
    try {
        # Native stderr can be a normal warning; use the actual process exit code.
        $ErrorActionPreference = 'Continue'
        & $voicePython @Arguments 2>&1 | ForEach-Object {
            $voiceLine = $_.ToString()
            Add-Content -LiteralPath $script:voiceStepLog -Value $voiceLine -Encoding UTF8
            Write-Host $voiceLine
        }
        $voiceExitCode = $LASTEXITCODE
    } finally { $ErrorActionPreference = $voiceOldPreference }
    if ($voiceExitCode -ne 0) {
        throw ('Stage ' + $script:voiceStage + ' failed (exit ' + $voiceExitCode + '). See ' + $script:voiceStepLog)
    }
}

try {
    Set-VoiceStage 'waiting-for-downloads' 'Resuming the already running model and PyTorch downloads'
    do {
        $activeDownloads = @(Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object {
            ($_.CommandLine.Replace('\', '/') -like '*voice-engine/download_model.py*') -or
            ($_.CommandLine.Replace('\', '/') -like '*voice-engine/download_wheels.py*') -or
            ($_.CommandLine -like '*voice-engine*' -and $_.CommandLine -like '*-m pip install*')
        })
        if ($activeDownloads.Count) {
            Set-VoiceStage 'downloading' ('Active download/install processes: ' + $activeDownloads.Count)
            Start-Sleep -Seconds 10
        }
    } while ($activeDownloads.Count)

    & $voicePython -c 'import torch, torchaudio; assert torch.cuda.is_available(); print(torch.__version__)'
    if ($LASTEXITCODE -ne 0) {
        Set-VoiceStage 'installing-pytorch'
        Invoke-VoicePython @('-u', 'download_wheels.py')
        $localWheels = @(Get-ChildItem -LiteralPath (Join-Path $voiceRoot 'cache/wheels') -Filter '*.whl' | ForEach-Object FullName)
        Invoke-VoicePython (@('-m', 'pip', 'install') + $localWheels + @('--index-url', 'https://mirrors.aliyun.com/pypi/simple/', '--timeout', '45', '--retries', '2', '--progress-bar', 'off'))
    }

    Set-VoiceStage 'installing-voice-dependencies'
    Invoke-VoicePython @('-m', 'pip', 'install', '-r', 'requirements.txt', '--no-build-isolation', '--index-url', 'https://mirrors.aliyun.com/pypi/simple/', '--timeout', '45', '--retries', '2', '--progress-bar', 'off')
    Invoke-VoicePython @('-m', 'pip', 'check')
    & $voicePython -m pip freeze | Set-Content -LiteralPath (Join-Path $voiceRoot 'installed-packages.txt') -Encoding UTF8

    Set-VoiceStage 'verifying-model'
    Invoke-VoicePython @('-u', 'download_model.py')
    $env:HF_HUB_OFFLINE = '1'
    $env:TRANSFORMERS_OFFLINE = '1'
    Set-VoiceStage 'checking-preview'
    Invoke-VoicePython @('-u', 'preflight.py')
    Set-VoiceStage 'generating-preview'
    Invoke-VoicePython @('-u', 'preview.py')
    Set-VoiceStage 'preview-generated' 'Audio saved under output; human listening review is pending'
} catch {
    Set-VoiceStage 'failed' $_.Exception.Message
    Write-Error $_
    exit 1
}
