$ErrorActionPreference = 'Stop'
$portrait = 'E:\NimuQDock-dsh\companion\portrait'
$folder = Join-Path $portrait '07-服装与战斗设定'
$repo = 'https://github.com/roseion/dsh-dayu-fish-skin'
$base = 'https://cdn.jsdelivr.net/gh/roseion/dsh-dayu-fish-skin@main/fish'
$assets = @('whale-character','whale-curious','whale-excited','whale-happy','whale-idle','whale-jump','whale-review','whale-run-left','whale-run-right','whale-shy','whale-sleepy','whale-surprised','whale-wave')
$recordsPath = Join-Path $portrait 'ALTERNATE-SOURCE-REGISTER.json'
if (Test-Path -LiteralPath $recordsPath) { $reg = Get-Content -Raw -Encoding UTF8 $recordsPath | ConvertFrom-Json }
else { $reg = [PSCustomObject]@{ source=$repo; note='该仓库声明素材仅供个人学习使用；具体素材来源链按其 SOURCES.md 标注。'; items=@() } }
$known = @{}; foreach ($item in $reg.items) { $known[$item.file] = $true }
$saved = 0; $failed = @()
foreach ($asset in $assets) {
  $name = "deepseek-roseion-$asset.webp"
  $relative = '07-服装与战斗设定/' + $name
  $dest = Join-Path $folder $name
  if ($known.ContainsKey($relative) -or (Test-Path -LiteralPath $dest)) { Write-Output "EXISTS $name"; continue }
  $temp = $dest + '.download'
  try {
    $url = "$base/$asset.webp"
    Invoke-WebRequest -Uri $url -OutFile $temp -TimeoutSec 30
    $b = [IO.File]::ReadAllBytes($temp)
    $sig = if ($b.Length -ge 12) { [Text.Encoding]::ASCII.GetString($b,0,12) } else { '' }
    if ($b.Length -lt 5000 -or -not ($sig.StartsWith('RIFF') -and $sig.Substring(8,4) -eq 'WEBP')) { throw 'WebP signature/size check failed' }
    Move-Item -LiteralPath $temp -Destination $dest
    $hash = (Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash.ToLowerInvariant()
    $reg.items += [PSCustomObject]@{file=$relative;asset=$asset;source=$repo;sourceFile="fish/$asset.webp";downloadUrl=$url;sha256=$hash}
    $known[$relative] = $true; $saved++
    Write-Output "SAVED $name ($($b.Length) bytes)"
  } catch {
    Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue
    $failed += [PSCustomObject]@{file=$name;error=$_.Exception.Message}
    Write-Output "FAILED $name : $($_.Exception.Message)"
  }
}
$reg | Add-Member -NotePropertyName updatedAt -NotePropertyValue (Get-Date).ToUniversalTime().ToString('o') -Force
$reg | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $recordsPath -Encoding UTF8
Write-Output "SAVED=$saved FAILED=$($failed.Count) SOURCE=$repo"

