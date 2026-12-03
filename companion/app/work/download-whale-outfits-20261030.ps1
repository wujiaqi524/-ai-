$ErrorActionPreference = 'Stop'
$portrait = 'E:\NimuQDock-dsh\companion\portrait'
$cachePath = 'E:\NimuQDock-dsh\companion\app\work\works-source-cache-20261030.json'
$registerPath = Join-Path $portrait 'EXPLICIT-LICENSE-REGISTER.json'
$clothes = '女仆|新衣|服装|穿.*装|穿.*服|制服|水手服|JK|衬衫|工装|旗袍|和服|汉服|裙|丝袜|长袜|过膝袜|袜|衣服|衣着|外套|连衣裙|礼服|泳装|maid|outfit|uniform|stocking|thigh.?high|sailor|dress'
$avoid = '内衣|裸体|裸露|色情|成人|性暗示|乳房|胸部裸'
$data = Get-Content -Raw -Encoding UTF8 $cachePath | ConvertFrom-Json
$register = Get-Content -Raw -Encoding UTF8 $registerPath | ConvertFrom-Json
$known = @{}; foreach ($x in $register.items) { $known[$x.id] = $true }
$items = @()
foreach ($entry in $data.items) {
    $text = [string]($entry.name + ' ' + $entry.description + ' ' + ($entry.tags -join ' '))
    if (($entry.characterIds -contains 'deepseek') -and
        ($entry.license.type -in @('cc0','cc-by-nc','submitter-permission','author-permission')) -and
        (-not $known.ContainsKey([string]$entry.id)) -and
        ($text -match $clothes) -and ($text -notmatch $avoid)) { $items += $entry }
}
$saved = 0; $failed = @()
foreach ($x in $items) {
    $ext = [IO.Path]::GetExtension(([uri]$x.image.displayUrl).AbsolutePath).ToLowerInvariant()
    if ($ext -notin @('.png','.jpg','.jpeg','.webp','.gif')) { $ext = '.webp' }
    $base = 'deepseek-outfit-' + ($x.slug -replace '[^\w-]','-')
    $name = $base + $ext
    $folder = Join-Path $portrait '07-服装与战斗设定'
    $dest = Join-Path $folder $name
    if (Test-Path -LiteralPath $dest) { $name = $base + '-' + $x.id.Substring([Math]::Max(0,$x.id.Length-6)) + $ext; $dest = Join-Path $folder $name }
    $temp = $dest + '.download'
    try {
        $url = if ($x.image.displayUrl) { $x.image.displayUrl } else { $x.image.thumbnailUrl }
        try { Invoke-WebRequest -Uri $url -OutFile $temp -TimeoutSec 25 } catch {
            if (-not $x.image.originalUrl) { throw }
            Invoke-WebRequest -Uri $x.image.originalUrl -OutFile $temp -TimeoutSec 25
        }
        $b = [IO.File]::ReadAllBytes($temp)
        $sig = if ($b.Length -ge 12) { [Text.Encoding]::ASCII.GetString($b,0,12) } else { '' }
        $valid = ($b.Length -gt 5000 -and (($sig.StartsWith('RIFF') -and $sig.Substring(8,4) -eq 'WEBP') -or $sig.StartsWith('GIF8') -or ($b[0] -eq 137 -and $b[1] -eq 80) -or ($b[0] -eq 255 -and $b[1] -eq 216)))
        if (-not $valid) { throw '图片校验失败' }
        Move-Item -LiteralPath $temp -Destination $dest -Force
        $hash = (Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash.ToLowerInvariant()
        $register.items += [PSCustomObject]@{
            file = '07-服装与战斗设定/' + $name; id = $x.id; title = $x.name
            creator = if ($x.author.name) { $x.author.name } else { $x.attribution.name }
            attribution = $x.attribution.name; source = if ($x.source.url) { $x.source.url } else { $x.url }
            originalUrl = $x.image.originalUrl; previewUrl = $url; license = $x.license.type
            licenseUrl = $x.license.url; licenseNote = $x.license.note; sha256 = $hash
        }
        $known[$x.id] = $true; $saved++
        Write-Output "SAVED $name [$($x.license.type)]"
    } catch {
        Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue
        $failed += [PSCustomObject]@{ id=$x.id; name=$x.name; error=$_.Exception.Message }
        Write-Output "SKIP $($x.id): $($_.Exception.Message)"
    }
}
$register.updatedAt = (Get-Date).ToUniversalTime().ToString('o')
$register | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $registerPath -Encoding UTF8
Write-Output "CANDIDATES=$($items.Count) SAVED=$saved FAILED=$($failed.Count)"
if ($failed.Count) { $failed | ConvertTo-Json -Compress | Write-Output }

