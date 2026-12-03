param([switch]$Apply)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')).TrimEnd('\')
$reportDir = Join-Path $root 'docs/review-20261129'

function Assert-Inside([string]$path) {
    $full = [IO.Path]::GetFullPath($path)
    if (-not $full.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw "Path outside workspace: $full"
    }
    $cursor = $full
    while ($cursor -ne $root) {
        if (Test-Path -LiteralPath $cursor) {
            $item = Get-Item -LiteralPath $cursor -Force
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked path refused: $cursor" }
        }
        $cursor = Split-Path -Parent $cursor
    }
    return $full
}

$relativePaths = @(
    '.playwright-cli',
    'companion/app/image-engine/flux2-lab/work/chunks',
    'companion/app/image-engine/tmp/component-chunks',
    'companion/app/image-engine/proxy-probe.part',
    'companion/app/voice-engine/cache/wheels',
    'companion/app/voice-engine/cache/pip',
    'companion/app/voice-engine/cache/tmp',
    'companion/app/work/conda-pkgs',
    'companion/app/work/pycache',
    'companion/app/work/python-3.12.10-embed-amd64.zip',
    'companion/app/work/misaki-main.zip',
    'companion/app/work/get-pip.py',
    'companion/app/wmi-test.txt',
    'companion/app/__pycache__',
    'companion/app/voice-engine/__pycache__'
)
# Only abandoned installer directories; never glob production assets or tests.
$work = Join-Path $root 'companion/app/work'
Get-ChildItem -LiteralPath $work -Directory -Force | Where-Object {
    $_.Name -match '^pip-(unpack|build-tracker|ephem-wheel-cache|install)-[A-Za-z0-9_-]+$' -and
    $_.LastWriteTime -lt (Get-Date).AddDays(-7)
} | ForEach-Object { $relativePaths += 'companion/app/work/' + $_.Name }

$plan = @()
foreach ($relative in $relativePaths) {
    $target = Assert-Inside (Join-Path $root $relative)
    if (-not (Test-Path -LiteralPath $target)) { continue }
    $item = Get-Item -LiteralPath $target -Force
    $children = @()
    if ($item.PSIsContainer) { $children = @(Get-ChildItem -LiteralPath $target -Recurse -Force) }
    foreach ($entry in $children) {
        if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked child refused: $($entry.FullName)" }
        $null = Assert-Inside $entry.FullName
    }
    $files = if ($item.PSIsContainer) { @($children | Where-Object { -not $_.PSIsContainer }) } else { @($item) }
    $bytes = ($files | Measure-Object -Property Length -Sum).Sum
    $plan += [pscustomobject]@{ path = $relative; files = $files.Count; bytes = [long]$bytes; removed = $false }
}

$verified = @()
if ($Apply -and $plan.Count) {
    $busy = @(Get-CimInstance Win32_Process | Where-Object {
        $_.Name -match '^(python|pythonw|node|sd-cli|pip|conda)(\.exe)?$' -and
        $_.CommandLine -match '(?i)(breeze_job\.py|sd-cli\.exe|setup\.py|download(?:_model|_wheels)?\.(?:py|mjs)|\bpip\s+install|\bconda\s+install)'
    })
    if ($busy.Count) { throw 'Generation or installation is active; cache cleanup refused.' }
    $image = Invoke-RestMethod -Uri 'http://127.0.0.1:9528/health' -TimeoutSec 5
    $voice = Invoke-RestMethod -Uri 'http://127.0.0.1:3081/self/api/voice-status' -Method Post -ContentType 'application/json' -Body '{}' -TimeoutSec 5
    if ($image.ok -ne $true -or $null -eq $image.imageGeneration.busy -or $image.imageGeneration.busy -or
        $voice.ok -ne $true -or $null -eq $voice.value.queue.active -or $voice.value.queue.active -or $voice.value.queue.waiting -gt 0) {
        throw 'Media services are unavailable or busy; cache cleanup refused.'
    }
    if ($plan.path -contains 'companion/app/image-engine/flux2-lab/work/chunks') {
        $flux = Join-Path $root 'companion/app/image-engine/flux2-lab'
        $manifest = Get-Content -LiteralPath (Join-Path $flux 'work/models-verified.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($name in @('klein-4b-Q4_0.gguf', 'qwen3-4b-Q4_K_M.gguf', 'flux2-vae.safetensors')) {
            $specs = @($manifest.files | Where-Object { $_.name -eq $name })
            if ($specs.Count -ne 1) { throw "Missing or duplicate model manifest entry: $name" }
            $file = Assert-Inside (Join-Path $flux ('models/' + $name))
            $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
            if ((Get-Item -LiteralPath $file).Length -ne $specs[0].size -or $hash -ne $specs[0].sha256) {
                throw "Model verification failed; all caches preserved: $name"
            }
            $verified += [pscustomobject]@{ name = $name; sha256 = $hash }
        }
    }
    New-Item -ItemType Directory -Path $reportDir -Force | Out-Null
    $reportFile = Join-Path $reportDir ('cleanup-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.json')
    $report = [pscustomobject]@{ createdAt = (Get-Date).ToString('o'); verifiedModels = $verified; entries = $plan; complete = $false }
    $report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $reportFile -Encoding UTF8
    foreach ($entry in $plan) {
        $target = Assert-Inside (Join-Path $root $entry.path)
        Remove-Item -LiteralPath $target -Recurse -Force
        $entry.removed = -not (Test-Path -LiteralPath $target)
        $report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $reportFile -Encoding UTF8
    }
    $report.complete = $true
    $report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $reportFile -Encoding UTF8
    Write-Output "Manifest: $reportFile"
}
$plan | Select-Object path, files, @{Name='MiB';Expression={[math]::Round($_.bytes / 1MB, 2)}}, removed | Format-Table -AutoSize
$total = ($plan | Measure-Object -Property bytes -Sum).Sum
Write-Output ('{0}: {1:N2} GiB; {2} targets' -f $(if ($Apply) { 'Removed' } else { 'Preview only' }), ($total / 1GB), $plan.Count)
