$ErrorActionPreference = 'Stop'
$portrait = 'E:\NimuQDock-dsh\companion\portrait'
$cachePath = 'E:\NimuQDock-dsh\companion\app\work\works-source-cache-20261030.json'
$registerPath = Join-Path $portrait 'PERSONAL-ONLY-UNKNOWN-LICENSE.json'
$ids = @(
  'sticker_f96efa85bb18508ade3d810f', # sailor uniform, dark knee socks, sakura path
  'sticker_9bd94f8abc11f360cab9a871', # sailor uniform at school track
  'sticker_bf18d2ebdcaf4387bd77e128', # navy school blazer, working
  'sticker_78a80484b08ea984b2468789', # sailor uniform and knee socks, reading
  'sticker_695eaf13f4eb3279ac35d827', # plaid uniform with dark tights
  'sticker_1c46cf69ab71da70861a144b', # sailor blouse, plaid skirt, classroom
  'sticker_a7452c2056dd71b15db0750d', # sailor uniform at school hallway
  'sticker_d37dd459d14b0ae82d2e891e', # tennis outfit
  'sticker_ad57db0e3970e6443bda8444', # group illustration with varied outfits
  'sticker_f1085396f4561628bd365891', # full-body witch dress
  'sticker_b25c31fdacafdafcb55b7fb8', # group in stage uniforms
  'sticker_cb5f5342ecff0ef907a4e8fc', # sailor maid at beach
  'sticker_6d5172208ae0da892e315414', # full-body Hanfu
  'sticker_51c7ca9079816201a03f28ce', # blue-white formal dress
  'sticker_547259593fedcbccbb56dd58', # multi-view character design sheet
  'sticker_13fe96c22d7bf663c9e60c8a', # standing full-body maid design
  'sticker_5a7bfe8375e21409a1246963'  # full-body navy and white maid design
)
$data = Get-Content -Raw -Encoding UTF8 $cachePath | ConvertFrom-Json
if (Test-Path -LiteralPath $registerPath) { $register = Get-Content -Raw -Encoding UTF8 $registerPath | ConvertFrom-Json }
else { $register = [PSCustomObject]@{ note='本地个人收藏；作品许可状态未确认。原作者和来源请以各作品档案页为准；不得据此推定可公开转载或发布。'; source='https://xn--pssy23gqgbz2d718b.com/about.html'; items=@() } }
$known = @{}; foreach ($item in $register.items) { $known[$item.id] = $true }
$saved = 0
foreach ($id in $ids) {
  if ($known.ContainsKey($id)) { continue }
  $x = $data.items | Where-Object { $_.id -eq $id } | Select-Object -First 1
  if (-not $x -or $x.license.type -ne 'unknown') { Write-Output "SKIP $id (not found or license changed)"; continue }
  $name = 'deepseek-fullbody-' + $x.slug + '.webp'
  $dest = Join-Path $portrait ('07-服装与战斗设定\' + $name)
  $temp = $dest + '.download'
  try {
    $url = if ($x.image.displayUrl) { $x.image.displayUrl } else { $x.image.thumbnailUrl }
    Invoke-WebRequest -Uri $url -OutFile $temp -TimeoutSec 30
    $b = [IO.File]::ReadAllBytes($temp)
    $sig = if ($b.Length -ge 12) { [Text.Encoding]::ASCII.GetString($b,0,12) } else { '' }
    if ($b.Length -lt 5000 -or -not ($sig.StartsWith('RIFF') -and $sig.Substring(8,4) -eq 'WEBP')) { throw '预览图未通过 WebP 完整性校验' }
    Move-Item -LiteralPath $temp -Destination $dest -Force
    $hash = (Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash.ToLowerInvariant()
    $register.items += [PSCustomObject]@{
      file='07-服装与战斗设定/' + $name; id=$x.id; title=$x.name
      creator=$x.author.name; source=$x.source.url; detailUrl=$x.url
      originalUrl=$x.image.originalUrl; downloadedUrl=$url; license='unknown'
      licenseNote='档案标记为授权状态不明；仅按用户要求保存作本地个人收藏，不代表获准转载或公开分享。'
      sha256=$hash
    }
    $known[$id] = $true; $saved++
    Write-Output "SAVED $name (license unknown; recorded)"
  } catch {
    Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue
    Write-Output "FAILED $id : $($_.Exception.Message)"
  }
}
$register | Add-Member -NotePropertyName updatedAt -NotePropertyValue (Get-Date).ToUniversalTime().ToString('o') -Force
$register | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $registerPath -Encoding UTF8
Write-Output "SAVED=$saved"




