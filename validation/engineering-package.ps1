# Run after the independent checks, release builder and browser replay.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$bundle = Join-Path $root 'output/Engineering'
$cache = Join-Path $root '.orbital-cache/engineering'
$archive = Join-Path $root 'output/Meridian-systems.zip'
foreach ($name in 'overview','redesign','original-comparison','geometry','mobile','requirements','fleet','uncertainty','flight','response','dose','audit','network','network-overview','network-checks','stations') {
    Copy-Item -LiteralPath (Join-Path $cache ('ui/' + $name + '.png')) -Destination $bundle
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'engineering-independent.json') -Destination $bundle
$check = Get-Content -LiteralPath (Join-Path $cache 'signals-check.log') -Raw
$parsed = $check | ConvertFrom-Json
if (-not $parsed.checkpointMatched -or $parsed.fits.Count -lt 1) { throw 'Missing calibration verification' }
[System.IO.File]::WriteAllText((Join-Path $bundle 'engineering-signals-reference.json'),$check,[Text.UTF8Encoding]::new($false))
Compress-Archive -LiteralPath $bundle -DestinationPath $archive -Force
Get-Item -LiteralPath $archive | Select-Object FullName,Length
Get-FileHash -LiteralPath $archive
