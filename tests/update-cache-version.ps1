# Записує в sw.js версію, що відповідає поточним файлам прекешу. Запускати після будь-якої їх зміни
# й після злиття гілок. Номер (v87) змінюйте параметром -Release для нового випуску.
param(
  [string]$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path,
  [ValidateRange(0, 100000)]
  [int]$Release = 0
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'precache-digest.ps1')

$swPath = Join-Path $Root 'sw.js'
$utf8 = [Text.UTF8Encoding]::new($false)
$source = [IO.File]::ReadAllText($swPath, $utf8)
$current = [regex]::Match($source, "const CACHE_VERSION = 'office-plus-v(\d+)-[0-9a-f]+';")
if (-not $current.Success) { throw 'CACHE_VERSION was not found in sw.js.' }
$number = if ($Release -gt 0) { $Release } else { [int]$current.Groups[1].Value }
$version = "office-plus-v$number-$(Get-PrecacheDigest -Root $Root)"
[IO.File]::WriteAllText($swPath, $source.Replace($current.Value, "const CACHE_VERSION = '$version';"), $utf8)
Write-Output "CACHE_VERSION = $version"
