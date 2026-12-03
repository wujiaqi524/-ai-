$ErrorActionPreference = 'Stop'
$root = 'E:\NimuQDock-dsh\companion\portrait'
$dir = Join-Path $root '07-服装与战斗设定'
$repo = 'https://github.com/1190fasheqi/dafeiyu-pet'
$base = 'https://cdn.jsdelivr.net/gh/1190fasheqi/dafeiyu-pet@main/sprites'
$regPath = Join-Path $root 'ALTERNATE-SOURCE-REGISTER.json'
$reg = Get-Content -Raw -Encoding UTF8 $regPath | ConvertFrom-Json
$poses = @(
  @{ src = '正面.png'; name = 'deepseek-1190-front.png'; label = '正面全身' },
  @{ src = '侧面.png'; name = 'deepseek-1190-side.png'; label = '侧面全身' },
  @{ src = '背面.png'; name = 'deepseek-1190-back.png'; label = '背面全身' }
)
$saved = 0
foreach ($pose in $poses) {
  $relative = '07-服装与战斗设定/' + $pose.name
  $dest = Join-Path $dir $pose.name
  if (Test-Path -LiteralPath $dest) { continue }
  $temp = $dest + '.download'
  try {
    $url = $base + '/' + [uri]::EscapeDataString($pose.src)
    Invoke-WebRequest -Uri $url -OutFile $temp -TimeoutSec 30
    $b = [IO.File]::ReadAllBytes($temp)
    if ($b.Length -lt 10000 -or $b[0] -ne 137 -or $b[1] -ne 80 -or $b[2] -ne 78 -or $b[3] -ne 71) { throw 'PNG signature/size failed' }
    Move-Item -LiteralPath $temp -Destination $dest
    $hash = (Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash.ToLowerInvariant()
    $reg.items += [PSCustomObject]@{
      file = $relative; title = $pose.label; source = $repo
      sourceFile = 'sprites/' + $pose.src; downloadUrl = $url
      attribution = '1190fasheqi'; license = 'Repository MIT; image scope not separately specified'
      sha256 = $hash
    }
    $saved++
    Write-Output "SAVED $relative ($($b.Length) bytes)"
  } catch {
    Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue
    Write-Output "FAILED $relative : $($_.Exception.Message)"
  }
}
$reg | Add-Member -NotePropertyName updatedAt -NotePropertyValue (Get-Date).ToUniversalTime().ToString('o') -Force
$reg | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $regPath -Encoding UTF8
Write-Output "SAVED=$saved"

