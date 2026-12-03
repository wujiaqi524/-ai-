$ErrorActionPreference = 'Stop'
$portrait = 'E:\NimuQDock-dsh\companion\portrait'
$folder = Join-Path $portrait '07-服装与战斗设定'
$repo = 'https://github.com/YunYueSama/codex-deepseek-pet'
$base = 'https://cdn.jsdelivr.net/gh/YunYueSama/codex-deepseek-pet@main/assets/pet'
$poses = @('curious','excited','happy','idle','jump','review','shy','sleepy','surprised','wave')
$saved = 0; $failed = @()
foreach ($pose in $poses) {
  $name = "deepseek-yunyue-$pose.png"
  $dest = Join-Path $folder $name
  if (Test-Path -LiteralPath $dest) { Write-Output "EXISTS $name"; continue }
  $temp = $dest + '.download'
  try {
    Invoke-WebRequest -Uri "$base/$pose.png" -OutFile $temp -TimeoutSec 30
    $b = [IO.File]::ReadAllBytes($temp)
    if ($b.Length -lt 10000 -or $b[0] -ne 137 -or $b[1] -ne 80 -or $b[2] -ne 78 -or $b[3] -ne 71) { throw 'PNG signature/size check failed' }
    Move-Item -LiteralPath $temp -Destination $dest
    $saved++
    Write-Output "SAVED $name ($($b.Length) bytes)"
  } catch {
    Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue
    $failed += [PSCustomObject]@{file=$name;error=$_.Exception.Message}
    Write-Output "FAILED $name : $($_.Exception.Message)"
  }
}
Write-Output "SAVED=$saved FAILED=$($failed.Count) SOURCE=$repo"

