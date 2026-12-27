# Відбиток усіх файлів прекешу й самого sw.js (без рядка версії). Його кінець CACHE_VERSION
# порівнює static-ui-audit.ps1, а записує update-cache-version.ps1.
function Get-PrecacheDigest {
  param([Parameter(Mandatory = $true)][string]$Root)

  $latin = [Text.Encoding]::GetEncoding(28591)
  $swText = $latin.GetString([IO.File]::ReadAllBytes((Join-Path $Root 'sw.js')))
  [string[]]$assets = @([regex]::Matches($swText, "'\./([^']+)'") |
    ForEach-Object { $_.Groups[1].Value } |
    Where-Object { $_ -notin @('__offline_status__', 'sw.js') } |
    Select-Object -Unique)
  # Порядок не має залежати від мови системи.
  [Array]::Sort($assets, [StringComparer]::Ordinal)

  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $summary = New-Object Text.StringBuilder
    $worker = [regex]::Replace($swText, "const CACHE_VERSION = '[^']+';", '').Replace("`r", '')
    [void]$summary.Append([Convert]::ToBase64String($sha.ComputeHash($latin.GetBytes($worker))))
    foreach ($asset in $assets) {
      $path = Join-Path $Root $asset
      if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { continue }
      $bytes = [IO.File]::ReadAllBytes($path)
      # Git на Windows міняє кінці рядків, тож у текстових файлах їх не враховуємо.
      if ($asset -notmatch '\.(?:png|jpe?g|webp|ico|woff2|docx)$') { $bytes = $latin.GetBytes($latin.GetString($bytes).Replace("`r", '')) }
      [void]$summary.Append("`n$asset ").Append([Convert]::ToBase64String($sha.ComputeHash($bytes)))
    }
    $hash = $sha.ComputeHash($latin.GetBytes($summary.ToString()))
    return (-join ($hash[0..3] | ForEach-Object { $_.ToString('x2') }))
  } finally {
    $sha.Dispose()
  }
}
