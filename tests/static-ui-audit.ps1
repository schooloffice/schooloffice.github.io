param(
  [string]$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()

$services = @(
  @{ Key = 'text'; Path = 'text'; Menu = @('file', 'edit', 'insert', 'format', 'view', 'help'); ActionFiles = @('text/ui/menu.js'); CommandFiles = @('text/js/app.js'); FilePickerFiles = @('text/ui/menu.js', 'text/ui/editor.js'); OptionalIds = @() },
  @{ Key = 'tables'; Path = 'tables'; Menu = @('file', 'edit', 'insert', 'format', 'data', 'view', 'help'); ActionFiles = @('tables/js/ui.js'); CommandFiles = @('tables/js/app.js'); FilePickerFiles = @('tables/js/ui.js', 'tables/js/workbook-file.js', 'tables/js/xlsx-file.js'); OptionalIds = @('header') },
  @{ Key = 'paint'; Path = 'paint'; Menu = @('file', 'edit', 'view', 'help'); ActionFiles = @('paint/js/app.js'); CommandFiles = @('paint/js/app.js'); FilePickerFiles = @('paint/js/document.js'); OptionalIds = @() },
  @{ Key = 'slides'; Path = 'slides'; Menu = @('file', 'edit', 'insert', 'slide', 'view', 'help'); ActionFiles = @('slides/js/app.js'); CommandFiles = @('slides/js/app.js'); FilePickerFiles = @('slides/js/app.js'); OptionalIds = @('imageAltField', 'altEditField', 'pickImageFile', 'linkUrlField', 'linkSlideField', 'linkError', 'actionTargetField', 'actionStartHiddenField', 'actionError','tableRowsField', 'tableColsField', 'tableHeaderField', 'tableStyleField', 'tableResizeWarning', 'tableResizeConfirmField', 'tableCellFillField', 'tableCellColorField', 'tableCellAlignField', 'tableCellVAlignField', 'tableCellBoldField', 'tableCellClearField', 'tableApplyFillField', 'tableApplyColorField', 'tableApplyAlignField', 'tableApplyVAlignField', 'tableApplyBoldField', 'tableRowWeightField', 'tableColumnWeightField', 'chartTypeField', 'chartTitleField', 'chartLegendField', 'chartDataField', 'chartError', 'transitionType', 'transitionDuration', 'transitionApplyAll') },
  @{ Key = 'flowcharts'; Path = 'flowcharts'; Menu = @('file', 'edit', 'insert', 'view', 'help'); ActionFiles = @('flowcharts/js/editor.js', 'flowcharts/js/menu-actions.js'); CommandFiles = @('flowcharts/js/editor.js', 'flowcharts/js/project-io.js', 'flowcharts/js/menu-actions.js'); FilePickerFiles = @('flowcharts/js/editor.js', 'flowcharts/js/project-io.js'); OptionalIds = @('delete-button', 'help-button') },
  @{ Key = 'vector'; Path = 'vector'; Menu = @('file', 'edit', 'insert', 'format', 'help'); ActionFiles = @('vector/js/app.js'); CommandFiles = @('vector/js/app.js'); FilePickerFiles = @('vector/js/app.js'); OptionalIds = @() }
)

$requiredRootFiles = @(
  'OFFICE_UI_STANDARD.md',
  'UI_INTEGRATION_GUIDE.md',
  'UI_TOKENS.css',
  'shell-overrides.css',
  'design-tokens.json',
  'SERVICE_THEME_MAP.json',
  'KEYBOARD_SHORTCUTS.md',
  'WORKSPACE_ACCESSIBILITY.md',
  'MODAL_STANDARD.md',
  'DROPDOWN_STANDARD.md',
  'CONTEXTUAL_UI_STANDARD.md',
  'PILOT_READINESS.md',
  'COMPONENT_CHECKLIST.md',
  'CHANGELOG.md',
  'CHANGELOG_STANDARD.md',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  '_headers',
  'office-storage.js',
  'landing.js',
  'teacher/index.html',
  'text/core/storage.js',
  'tables/js/grid-viewport.js',
  'office-shell.js',
  'office-ui.js',
  'offline.js',
  'sw.js',
  'tests/offline-smoke.html',
  'tests/run-offline-smoke.ps1',
  'tests/test-process-helpers.ps1',
  'tests/responsive-smoke.html'
)

$failures = New-Object System.Collections.Generic.List[string]
$warnings = New-Object System.Collections.Generic.List[string]

function Assert-True {
  param([bool]$Condition, [string]$Message)
  if (-not $Condition) { $script:failures.Add($Message) }
}

function Add-Warning {
  param([string]$Message)
  $script:warnings.Add($Message)
}

function Assert-CommandOrder {
  param(
    [string]$Html,
    [string]$ServicePath
  )

  $requiredCommands = @('new', 'open', 'save', 'undo', 'redo')
  $lastIndex = -1
  foreach ($command in $requiredCommands) {
    $match = [regex]::Match($Html, "data-office-command=""$command""")
    Assert-True $match.Success "${ServicePath}: toolbar is missing standard command marker: $command"
    if ($match.Success) {
      Assert-True ($match.Index -gt $lastIndex) "${ServicePath}: standard toolbar command order is wrong near: $command"
      $lastIndex = $match.Index
    }
  }
}

function Get-HtmlAttribute {
  param(
    [string]$Tag,
    [string]$Name
  )

  $match = [regex]::Match($Tag, "\s$([regex]::Escape($Name))=""([^""]+)""")
  if ($match.Success) { return $match.Groups[1].Value }
  return $null
}

function Get-ServiceActionSource {
  param([hashtable]$Service)

  $source = ''
  foreach ($actionFile in $Service.ActionFiles) {
    $actionPath = Join-Path $Root $actionFile
    Assert-True (Test-Path $actionPath) "$($Service.Path): action dispatcher file is missing: $actionFile"
    if (Test-Path $actionPath) {
      $source += "`n" + (Get-Content -Raw -Encoding UTF8 $actionPath)
    }
  }
  return $source
}

function Assert-SaveCommandContract {
  param(
    [hashtable]$Service,
    [string]$Html,
    [string]$ActionSource
  )

  $saveButtons = [regex]::Matches($Html, '<button\b(?=[^>]*data-office-command="save")[^>]*>')
  Assert-True ($saveButtons.Count -eq 1) "$($Service.Path): expected exactly one toolbar button with data-office-command=""save"""
  if ($saveButtons.Count -ne 1) { return }

  $saveTag = $saveButtons[0].Value
  $action = Get-HtmlAttribute $saveTag 'data-action'
  $menuAction = Get-HtmlAttribute $saveTag 'data-menu-action'
  $buttonId = Get-HtmlAttribute $saveTag 'id'
  $handledActions = Get-RegexGroupValues $ActionSource 'case\s+[''"]([^''"]+)[''"]'

  if ($action) {
    Assert-True ($handledActions -contains $action) "$($Service.Path): Save toolbar data-action has no dispatcher case: $action"
    return
  }

  if ($menuAction) {
    Assert-True ($handledActions -contains $menuAction) "$($Service.Path): Save toolbar data-menu-action has no dispatcher case: $menuAction"
    return
  }

  if ($Service.SaveDirectPattern) {
    Assert-True ($ActionSource -match $Service.SaveDirectPattern) "$($Service.Path): Save toolbar button uses direct binding, but the expected click listener was not found"
    return
  }

  Assert-True $false "$($Service.Path): Save toolbar button must use data-action, data-menu-action, or an explicit SaveDirectPattern contract$(if ($buttonId) { " (id: $buttonId)" } else { '' })"
}

function Get-CommandActionFromButtonTag {
  param([string]$Tag)

  foreach ($attribute in @('data-action', 'data-menu-action', 'data-history-action')) {
    $value = Get-HtmlAttribute $Tag $attribute
    if ($value) { return $value }
  }
  return $null
}

function Assert-MenuToolbarCommandParity {
  param(
    [hashtable]$Service,
    [string]$Html
  )

  foreach ($command in @('new', 'open', 'save', 'undo', 'redo')) {
    $toolbarMatches = [regex]::Matches($Html, "<button\b(?=[^>]*data-office-command=""$command"")[^>]*>")
    Assert-True ($toolbarMatches.Count -eq 1) "$($Service.Path): expected exactly one toolbar button for standard command: $command"
    if ($toolbarMatches.Count -ne 1) { continue }

    $toolbarAction = Get-CommandActionFromButtonTag $toolbarMatches[0].Value
    Assert-True (!!$toolbarAction) "$($Service.Path): toolbar command $command must expose data-action, data-menu-action, or data-history-action"
    if (!$toolbarAction) { continue }

    $menuPattern = "<button\b(?=[^>]*class=""[^""]*\bmenu-item\b)(?=[^>]*data-action=""$([regex]::Escape($toolbarAction))"")[^>]*>"
    Assert-True ([regex]::IsMatch($Html, $menuPattern)) "$($Service.Path): toolbar command $command uses '$toolbarAction', but no matching main-menu item was found"
  }
}

function Assert-CommandAdapterContract {
  param([hashtable]$Service)

  $source = ''
  foreach ($commandFile in $Service.CommandFiles) {
    $commandPath = Join-Path $Root $commandFile
    Assert-True (Test-Path $commandPath) "$($Service.Path): command adapter file is missing: $commandFile"
    if (Test-Path $commandPath) {
      $source += "`n" + (Get-Content -Raw -Encoding UTF8 $commandPath)
    }
  }

  Assert-True ($source -match 'Office(?:UI|Shell)\?*\.registerCommands\?*\.') "$($Service.Path): must register standard commands through OfficeUI.registerCommands or OfficeShell.registerCommands"
  foreach ($command in @('new', 'open', 'save', 'undo', 'redo')) {
    Assert-True ($source -match "(^|[\{\s,])$command\s*:") "$($Service.Path): OfficeUI.registerCommands must expose command: $command"
    $routingPattern = "(?:Office(?:UI|Shell)\?*\.runCommand\?*\.?\(|runOfficeCommand\()[\s\S]{0,90}['""]$command['""]"
    Assert-True ($source -match $routingPattern) "$($Service.Path): standard command entry points should route $command through OfficeUI.runCommand or OfficeShell.runCommand"
  }
}

function Assert-FilePickerContract {
  param([hashtable]$Service)

  $source = ''
  foreach ($filePickerFile in $Service.FilePickerFiles) {
    $filePickerPath = Join-Path $Root $filePickerFile
    Assert-True (Test-Path $filePickerPath) "$($Service.Path): file picker adapter file is missing: $filePickerFile"
    if (Test-Path $filePickerPath) {
      $source += "`n" + (Get-Content -Raw -Encoding UTF8 $filePickerPath)
    }
  }

  Assert-True ($source -match 'Office(?:UI|Shell)\?*\.openFilePicker\?*\.') "$($Service.Path): file-open entry points should use OfficeUI.openFilePicker or OfficeShell.openFilePicker"
}

function Assert-StylesheetOrder {
  param(
    [string]$Html,
    [string]$ServicePath
  )

  $tokens = [regex]::Matches($Html, 'href="\.\./UI_TOKENS\.css"')
  $local = [regex]::Matches($Html, 'href="style\.css"')
  $overrides = [regex]::Matches($Html, 'href="\.\./shell-overrides\.css"')
  Assert-True ($tokens.Count -eq 1) "${ServicePath}: UI_TOKENS.css should be linked exactly once"
  Assert-True ($local.Count -eq 1) "${ServicePath}: local style.css should be linked exactly once"
  Assert-True ($overrides.Count -eq 1) "${ServicePath}: shell-overrides.css should be linked exactly once"
  if ($tokens.Count -eq 1 -and $local.Count -eq 1 -and $overrides.Count -eq 1) {
    Assert-True ($tokens[0].Index -lt $local[0].Index) "${ServicePath}: UI_TOKENS.css must load before local style.css"
    Assert-True ($local[0].Index -lt $overrides[0].Index) "${ServicePath}: shell-overrides.css must load after local style.css"
  }
}

function Get-RegexGroupValues {
  param([string]$Content, [string]$Pattern)
  [regex]::Matches($Content, $Pattern) |
    ForEach-Object { $_.Groups[1].Value } |
    Sort-Object -Unique
}

function Get-FirstMatchedGroupValue {
  param([System.Text.RegularExpressions.Match]$Match)
  for ($i = 1; $i -lt $Match.Groups.Count; $i++) {
    if ($Match.Groups[$i].Success) { return $Match.Groups[$i].Value }
  }
  return $null
}

function Test-ExternalOrVirtualPath {
  param([string]$Path)
  return $Path -match '^(?:https?:|mailto:|tel:|data:|blob:|#|/)' -or $Path -eq ''
}

function Assert-CspBaseline {
  param(
    [string]$Html,
    [string]$PathLabel
  )

  $match = [regex]::Match($Html, '<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"')
  Assert-True $match.Success "${PathLabel}: production HTML must declare a Content-Security-Policy meta tag"
  if (-not $match.Success) { return }

  $policy = $match.Groups[1].Value
  foreach ($directive in @(
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "worker-src 'self' blob:"
  )) {
    Assert-True ($policy.Contains($directive)) "${PathLabel}: CSP is missing directive: $directive"
  }
  # frame-ancestors у <meta> браузер ігнорує, тож він має бути в _headers — разом із тією самою політикою.
  Assert-True ($policy -notmatch 'frame-ancestors') "${PathLabel}: frame-ancestors does not work in a meta tag; keep it in _headers"
  $siteHeaders = Get-Content -Raw -Encoding UTF8 (Join-Path $Root '_headers')
  Assert-True ($siteHeaders.Contains("Content-Security-Policy: $policy frame-ancestors 'self';")) "${PathLabel}: CSP in the meta tag and in _headers must match"
  Assert-True ($policy -notmatch "script-src[^;]*'unsafe-inline'") "${PathLabel}: CSP must not allow inline scripts"
  Assert-True ($policy -notmatch 'connect-src[^;]*https:') "${PathLabel}: CSP must not allow arbitrary HTTPS connections"
}

function Assert-BlankLinksAreIsolated {
  param(
    [string]$Html,
    [string]$PathLabel
  )

  $blankLinks = [regex]::Matches($Html, '<a\b(?=[^>]*\starget="_blank")[^>]*>')
  foreach ($link in $blankLinks) {
    $tag = $link.Value
    $rel = Get-HtmlAttribute $tag 'rel'
    Assert-True ($rel -and $rel -match '(^|\s)noopener(\s|$)' -and $rel -match '(^|\s)noreferrer(\s|$)') "${PathLabel}: target=""_blank"" link must use rel=""noopener noreferrer"": $tag"
  }
}

function Assert-ProductionHtmlSecurityBaseline {
  param(
    [string]$Html,
    [string]$PathLabel
  )

  Assert-CspBaseline $Html $PathLabel
  Assert-BlankLinksAreIsolated $Html $PathLabel
  Assert-True ($Html -notmatch '\bhref\s*=\s*["'']javascript:') "${PathLabel}: production HTML must not use javascript: links"
  Assert-True ($Html -notmatch '<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?</script>') "${PathLabel}: inline scripts must be moved to local JavaScript files"
}

function Assert-LocalHtmlAssetsExist {
  param(
    [string]$Html,
    [string]$IndexPath,
    [string]$ServicePath
  )

  $serviceRoot = Split-Path -Parent $IndexPath
  $assetMatches = [regex]::Matches($Html, '<(?:script|link|img|source)\b[^>]*(?:src|href)="([^"]+)"')
  foreach ($match in $assetMatches) {
    $assetPath = $match.Groups[1].Value
    if (Test-ExternalOrVirtualPath $assetPath) { continue }
    $assetPathWithoutQuery = ($assetPath -split '[?#]', 2)[0]
    $resolved = Join-Path $serviceRoot $assetPathWithoutQuery
    Assert-True (Test-Path $resolved) "${ServicePath}: local asset path does not exist: $assetPath"
  }
}

# Офлайн-обіцянка пакета тримається лише поки сторінки не тягнуть скриптів чи стилів із мережі:
# сторонні бандли мають лежати у vendor/ і потрапляти в прекеш sw.js.
function Assert-NoExternalHtmlAssets {
  param(
    [string]$Html,
    [string]$Label
  )

  $externalMatches = [regex]::Matches($Html, '<(?:script|link)\b(?![^>]*rel="canonical")[^>]*(?:src|href)="((?:https?:)?//[^"]+)"')
  foreach ($match in $externalMatches) {
    Assert-True $false "${Label}: external script/style must be vendored locally: $($match.Groups[1].Value)"
  }
}

function Get-LocalHtmlAssetPaths {
  param(
    [string]$Html,
    [string]$IndexPath
  )

  $htmlRoot = Split-Path -Parent $IndexPath
  $assetMatches = [regex]::Matches($Html, '<(?:script|link|img|source)\b[^>]*(?:src|href)="([^"]+)"')
  foreach ($match in $assetMatches) {
    $assetPath = $match.Groups[1].Value
    if (Test-ExternalOrVirtualPath $assetPath) { continue }

    $assetPathWithoutQuery = ($assetPath -split '[?#]', 2)[0]
    $resolved = [IO.Path]::GetFullPath((Join-Path $htmlRoot $assetPathWithoutQuery))
    if (-not $resolved.StartsWith($Root, [StringComparison]::OrdinalIgnoreCase)) { continue }
    if (-not (Test-Path $resolved -PathType Leaf)) { continue }

    $relative = $resolved.Substring($Root.Length).TrimStart('\', '/').Replace('\', '/')
    "./$relative"
  }
}

function Assert-StaticIdReferencesExist {
  param(
    [string]$Html,
    [string]$ServiceRoot,
    [string]$ServicePath,
    [string[]]$OptionalIds
  )

  $ids = Get-RegexGroupValues $Html '\sid="([^"]+)"'
  $optional = @($OptionalIds)
  $scriptFiles = Get-ChildItem -Path $ServiceRoot -Recurse -File -Include '*.js'
  $idPattern = 'getElementById\([''"]([^''"]+)[''"]\)|\$\([''"]#([^''"]+)[''"]\)|utils\.\$\([''"]([^''"]+)[''"]\)'

  foreach ($scriptFile in $scriptFiles) {
    $relativePath = $scriptFile.FullName.Substring($Root.Length).TrimStart('\', '/').Replace('\', '/')
    $content = Get-Content -Raw -Encoding UTF8 $scriptFile.FullName
    $refs = [regex]::Matches($content, $idPattern) |
      ForEach-Object { Get-FirstMatchedGroupValue $_ } |
      Where-Object { $_ } |
      Sort-Object -Unique

    foreach ($ref in $refs) {
      if ($optional -contains $ref) { continue }
      Assert-True ($ids -contains $ref) "${relativePath}: static id reference has no matching HTML id: $ref"
    }
  }
}

. (Join-Path $PSScriptRoot 'precache-digest.ps1')

function Assert-ServiceWorkerPrecache {
  param([string]$ServiceWorkerContent)

  $precacheAssets = [regex]::Matches($ServiceWorkerContent, "['""](\./[^'""]+)['""]") |
    ForEach-Object { $_.Groups[1].Value } |
    Where-Object { $_ -ne './__offline_status__' } |
    Sort-Object -Unique

  foreach ($asset in $precacheAssets) {
    $localPath = Join-Path $Root ($asset.Substring(2) -replace '/', [IO.Path]::DirectorySeparatorChar)
    Assert-True (Test-Path $localPath) "sw.js: precache asset does not exist: $asset"
  }

  $requiredAssets = New-Object System.Collections.Generic.HashSet[string]
  foreach ($asset in @(
    './index.html',
    './landing.js',
    './teacher/index.html',
    './office-storage.js',
    './office-shell.js',
    './office-ui.js',
    './office-shapes.js',
    './offline.js',
    './UI_TOKENS.css',
    './shell-overrides.css',
    './design-tokens.json',
    './SERVICE_THEME_MAP.json'
  )) {
    [void]$requiredAssets.Add($asset)
  }

  foreach ($service in $services) {
    [void]$requiredAssets.Add("./$($service.Path)/index.html")
    $indexPath = Join-Path (Join-Path $Root $service.Path) 'index.html'
    if (-not (Test-Path $indexPath)) { continue }
    $html = Get-Content -Raw -Encoding UTF8 $indexPath
    foreach ($asset in Get-LocalHtmlAssetPaths $html $indexPath) {
      [void]$requiredAssets.Add($asset)
    }
  }

  foreach ($asset in $requiredAssets) {
    Assert-True ($precacheAssets -contains $asset) "sw.js: named offline asset groups are missing required local asset: $asset"
  }
}

foreach ($file in $requiredRootFiles) {
  Assert-True (Test-Path (Join-Path $Root $file)) "Missing required root standard file: $file"
}

# Кожен файл vendor/ описано в THIRD_PARTY_NOTICES.md, і він збігається з опублікованим у npm.
$noticesText = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'THIRD_PARTY_NOTICES.md')
$latinEncoding = [Text.Encoding]::GetEncoding(28591)
foreach ($vendorFile in (Get-ChildItem -Path (Join-Path $Root 'vendor') -Recurse -File)) {
  $vendorPath = $vendorFile.FullName.Substring((Join-Path $Root '').TrimEnd('\').Length + 1).Replace('\', '/')
  $vendorBytes = [IO.File]::ReadAllBytes($vendorFile.FullName)
  # Git на Windows міняє кінці рядків у текстових файлах.
  if ($vendorFile.Extension -ne '.woff2') { $vendorBytes = $latinEncoding.GetBytes($latinEncoding.GetString($vendorBytes).Replace("`r", '')) }
  $vendorHash = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($vendorBytes)).Replace('-', '')
  Assert-True ($noticesText -match "(?m)^\|[^\r\n]*``$([regex]::Escape($vendorPath))``[^\r\n]*``$vendorHash``") "${vendorPath}: version and SHA-256 must match THIRD_PARTY_NOTICES.md"
}

foreach ($removed in @('html2canvas', 'html2pdf', 'mammoth', 'fontawesome')) {
  Assert-True (-not (Test-Path (Join-Path $Root "vendor/$removed"))) "vendor/${removed}: the library is no longer used and must not return"
}

# Ці теки не обходимо зовсім: робочі копії агентів і службові файли не є кодом продукту, а в tests/ під час
# browser smoke зникають профілі Chrome, і обхід падав посередині.
$skippedFolders = @('vendor', 'tests', 'node_modules')
$productionJsFiles = @(Get-ChildItem -Path $Root -File -Filter '*.js') +
  @(Get-ChildItem -Path $Root -Directory | Where-Object { $_.Name -notin $skippedFolders -and $_.Name -notlike '.*' } |
    ForEach-Object { Get-ChildItem -Path $_.FullName -Recurse -File -Filter '*.js' })

# Тексти інтерфейсу (OFFICE_UI_STANDARD.md): звертання на «ви», без жаргону розробки й вигуків.
$informalPattern = '(?<!\p{L})(натисни|введи|обери|вибери|додай|виділи|перетягни|клікни|клацни|спробуй|створи|створюй|збережи|використовуй|почни|привіт|пілот\p{L}*)(?!\p{L})'
$wordingFiles = @($productionJsFiles) + @(Get-ChildItem -Path $Root -Filter 'index.html') +
  @('text', 'tables', 'slides', 'paint', 'vector', 'flowcharts' | ForEach-Object { Get-ChildItem -Path (Join-Path $Root $_) -Filter '*.html' })
foreach ($wordingFile in $wordingFiles) {
  $relativePath = $wordingFile.FullName.Substring($Root.Length).TrimStart('\', '/').Replace('\', '/')
  $lineNumber = 0
  foreach ($line in (Get-Content -Encoding UTF8 $wordingFile.FullName)) {
    $lineNumber += 1
    if ($line -match '^\s*(//|/?\*|<!--)') { continue }
    $visible = $line -replace '\s//\s.*$', ''
    if ($visible -match $informalPattern) { Assert-True $false "${relativePath}:${lineNumber}: informal wording '$($Matches[0])', see OFFICE_UI_STANDARD.md" }
  }
}

$innerHtmlBaseline = 92
$innerHtmlCount = 0
foreach ($jsFile in $productionJsFiles) {
  $relativePath = $jsFile.FullName.Substring($Root.Length).TrimStart('\', '/').Replace('\', '/')
  $content = Get-Content -Raw -Encoding UTF8 $jsFile.FullName
  $fileInnerHtmlCount = [regex]::Matches($content, '\binnerHTML\b').Count
  if ($fileInnerHtmlCount -gt 0) {
    Add-Warning "${relativePath}: contains $fileInnerHtmlCount innerHTML reference(s); keep reducing this security debt"
  }
  $innerHtmlCount += $fileInnerHtmlCount
}

Assert-True ($innerHtmlCount -le $innerHtmlBaseline) "production JS innerHTML baseline increased: $innerHtmlCount > $innerHtmlBaseline"

$normativeDocFiles = @(
  'README.md',
  'UI_INTEGRATION_GUIDE.md',
  'COMPONENT_CHECKLIST.md',
  'APP_SHELL.html',
  'SHELL_COMPONENTS.md',
  'SERVICE_SHELL_BLUEPRINTS.md',
  'WORKSPACE_ACCESSIBILITY.md',
  'MODAL_STANDARD.md',
  'DROPDOWN_STANDARD.md',
  'CONTEXTUAL_UI_STANDARD.md',
  'UI_REVIEW_TEMPLATE.md',
  'OFFICE_UI_STANDARD.md',
  'CHANGELOG.md',
  'CHANGELOG_STANDARD.md'
)

$oldGlobalStandardFile = ('ART' + '_OFFICE_UI_STANDARD.md')

$legacyBrandPatterns = @(
  'data-art-service',
  '\.art-',
  '\bart-app\b',
  '\bart-header\b',
  '\bart-menubar\b',
  '\bart-toolbar\b',
  '\bart-statusbar\b',
  '\bart-workspace\b',
  '/office/art-',
  'UI_REVIEW_art-'
)

foreach ($docFile in $normativeDocFiles) {
  $fullPath = Join-Path $Root $docFile
  if (-not (Test-Path $fullPath)) { continue }
  $content = Get-Content -Raw -Encoding UTF8 $fullPath
  foreach ($pattern in $legacyBrandPatterns) {
    Assert-True ($content -notmatch $pattern) "${docFile}: contains legacy branded shell term matching ${pattern}"
  }
  Assert-True (-not $content.Contains($oldGlobalStandardFile)) "${docFile}: still references old global standard filename"
}

$rootIndexPath = Join-Path $Root 'index.html'
if (Test-Path $rootIndexPath) {
  $rootHtml = Get-Content -Raw -Encoding UTF8 $rootIndexPath
  Assert-ProductionHtmlSecurityBaseline $rootHtml 'index.html'
  Assert-NoExternalHtmlAssets $rootHtml 'index.html'
  Assert-True ($rootHtml.Contains('href="./teacher/"')) 'Landing page must link to the teacher guide'
  Assert-NoExternalHtmlAssets (Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'teacher/index.html')) 'teacher/index.html'
  Assert-True ($rootHtml -notmatch '/office/art-') "Root index still contains old /office/art-* links"
  Assert-True ($rootHtml -notmatch '/office/office-') "Root index contains invalid /office/office-* links"
  Assert-True ($rootHtml -notmatch "pathname\.endsWith\('/office'\)") "Standalone root index should not contain the old /office redirect"
  Assert-True ($rootHtml -match 'src="office-storage\.js"') "Root index must load office-storage.js"
  Assert-True ($rootHtml -match 'src="landing\.js"') "Root index must load the external landing.js bootstrap"
  Assert-True ([regex]::Matches($rootHtml, 'data-office-clear-drafts(?=\s|>)').Count -eq 1) "Root index must provide one clear-all-drafts control"
  Assert-True ([regex]::Matches($rootHtml, 'data-office-clear-drafts-result').Count -eq 1) "Root index must provide one clear-all-drafts result region"
  foreach ($service in $services) {
    Assert-True ($rootHtml -match "href=""$($service.Path)/""") "Root index is missing relative link to $($service.Path)/"
  }

  $landingClaims = @(
    @{ Card = 'ПЛЮС Слайди'; Forbidden = 'анімаці|мультимеді'; Message = 'must not claim animations or multimedia support' },
    @{ Card = 'ПЛЮС Малюнки'; Forbidden = '\.bmp'; Message = 'must not claim BMP support' },
    @{ Card = 'ПЛЮС Вектор'; Forbidden = 'Безьє|\bшар(?:и|ами)?\b'; Message = 'must not claim Bezier curves or layers' }
  )

  foreach ($claim in $landingClaims) {
    $title = [regex]::Escape($claim.Card)
    $cardMatch = [regex]::Match($rootHtml, "(?s)<article\b(?:(?!</article>).)*?<h2\b[^>]*>$title</h2>(?:(?!</article>).)*?</article>")
    Assert-True $cardMatch.Success "index.html: landing card is missing: $($claim.Card)"
    if ($cardMatch.Success) {
      Assert-True ($cardMatch.Value -notmatch $claim.Forbidden) "index.html: $($claim.Card) $($claim.Message)"
    }
  }
  Assert-True ($rootHtml -match '<span[^>]*class="[^"]*office-format-tag[^"]*"[^>]*>\s*\.xlsx\s*</span>') 'index.html: Tables card should advertise verified XLSX support'
  Assert-True ($rootHtml -match '<span[^>]*class="[^"]*office-format-tag[^"]*"[^>]*>\s*\.svg\s*</span>') 'index.html: Flowcharts card should advertise verified SVG export'
}

$appShellPath = Join-Path $Root 'APP_SHELL.html'
if (Test-Path $appShellPath) {
  Assert-ProductionHtmlSecurityBaseline (Get-Content -Raw -Encoding UTF8 $appShellPath) 'APP_SHELL.html'
}

$themeMapPath = Join-Path $Root 'SERVICE_THEME_MAP.json'
if (Test-Path $themeMapPath) {
  $themeMap = Get-Content -Raw -Encoding UTF8 $themeMapPath | ConvertFrom-Json
  foreach ($service in $services) {
    $serviceConfig = $themeMap.services.PSObject.Properties[$service.Key].Value
    Assert-True ($null -ne $serviceConfig) "SERVICE_THEME_MAP.json is missing $($service.Key)"
    Assert-True ($serviceConfig.serviceKey -eq $service.Key) "SERVICE_THEME_MAP.json has wrong serviceKey for $($service.Key)"
  }
}

foreach ($service in $services) {
  $serviceRoot = Join-Path $Root $service.Path
  $indexPath = Join-Path $serviceRoot 'index.html'
  Assert-True (Test-Path $serviceRoot) "Missing service directory: $($service.Path)"
  Assert-True (Test-Path $indexPath) "Missing index.html for service: $($service.Path)"
  Assert-True (Test-Path (Join-Path $serviceRoot 'UI_STANDARD.md')) "Missing UI_STANDARD.md for service: $($service.Path)"
  Assert-True (Test-Path (Join-Path $serviceRoot 'UI_MIGRATION_TO_STANDARD.md')) "Missing UI_MIGRATION_TO_STANDARD.md for service: $($service.Path)"

  if (-not (Test-Path $indexPath)) { continue }

  $html = Get-Content -Raw -Encoding UTF8 $indexPath
  Assert-ProductionHtmlSecurityBaseline $html "$($service.Path)/index.html"
  Assert-LocalHtmlAssetsExist $html $indexPath $service.Path
  Assert-NoExternalHtmlAssets $html "$($service.Path)/index.html"
  Assert-StaticIdReferencesExist $html $serviceRoot $service.Path $service.OptionalIds
  Assert-StylesheetOrder $html $service.Path

  $stylePath = Join-Path $serviceRoot 'style.css'
  Assert-True (Test-Path $stylePath) "$($service.Path): missing local style.css"
  if (Test-Path $stylePath) {
    $style = Get-Content -Raw -Encoding UTF8 $stylePath
    $localAccent = [regex]::Match($style, '--accent\s*:\s*(#[0-9a-fA-F]{6})')
    Assert-True $localAccent.Success "$($service.Path): local style.css should expose --accent for the service shell"
    if ($localAccent.Success -and (Test-Path $themeMapPath)) {
      $expectedAccent = $themeMap.services.PSObject.Properties[$service.Key].Value.accent
      Assert-True ($localAccent.Groups[1].Value.ToLowerInvariant() -eq $expectedAccent.ToLowerInvariant()) "$($service.Path): local --accent must match SERVICE_THEME_MAP.json ($expectedAccent)"
    }
    Assert-True ($style -notmatch '--office-[\w-]+\s*:') "$($service.Path): local style.css should not redefine shared --office-* tokens"
    Assert-True ($style -notmatch '(^|[}\r\n]\s*)[^{}]*\.office-[^{]+\{') "$($service.Path): local style.css should not redefine shared .office-* component selectors"
  }

  Assert-True ($html -match 'href="\.\./UI_TOKENS\.css"') "$($service.Path): UI_TOKENS.css is not linked before local styling"
  Assert-True ($html -match 'href="\.\./shell-overrides\.css"') "$($service.Path): shell-overrides.css is not linked after local styling"
  Assert-True ($html -match 'src="\.\./office-shell\.js"') "$($service.Path): office-shell.js is not linked"
  Assert-True ($html -match 'src="\.\./office-ui\.js"') "$($service.Path): office-ui.js is not linked"
  Assert-True ($html -match 'src="\.\./office-storage\.js"') "$($service.Path): office-storage.js is not linked"
  Assert-True ($html -match 'src="\.\./offline\.js"') "$($service.Path): offline.js is not registered"
  Assert-True ($html -match 'src="\.\./office-storage\.js"[\s\S]*src="(?:js/)?(?:storage|autosave)\.js"|src="\.\./office-storage\.js"[\s\S]*src="(?:core|js)/[^\"]*\.js"') "$($service.Path): office-storage.js must load before local storage/app modules"
  Assert-True ($html -match 'src="\.\./office-shell\.js"[\s\S]*src="\.\./office-ui\.js"') "$($service.Path): office-shell.js must be linked before office-ui.js"
  Assert-True ($html -match 'src="\.\./office-ui\.js"[\s\S]*src="\.\./offline\.js"') "$($service.Path): office-ui.js must be linked before offline.js"
  Assert-True ($html -match '<body[^>]*class="[^"]*\boffice-app\b[^"]*"') "$($service.Path): body is missing office-app class"
  Assert-True ($html -match "<body[^>]*data-office-service=""$($service.Key)""") "$($service.Path): body has missing or wrong data-office-service"
  Assert-True ($html -notmatch 'href="/office"') "$($service.Path): back link should be relative so custom domains under /office/ resolve correctly"
  Assert-True ($html -match '<header[^>]*class="[^"]*\boffice-header\b[^"]*"') "$($service.Path): header is missing office-header class"
  Assert-True ($html -match '<nav[^>]*class="[^"]*\boffice-menubar\b[^"]*"') "$($service.Path): menubar is missing office-menubar class"
  Assert-True ($html -match 'class="[^"]*\boffice-toolbar\b[^"]*"') "$($service.Path): toolbar is missing office-toolbar class"
  Assert-True ($html -match 'class="[^"]*\boffice-workspace\b[^"]*"') "$($service.Path): workspace is missing office-workspace class"
  Assert-True ($html -match 'class="[^"]*\boffice-statusbar\b[^"]*"') "$($service.Path): statusbar is missing office-statusbar class"
  Assert-True ($html -match '<footer[^>]*class="[^"]*\boffice-statusbar\b[^"]*"[^>]*aria-label=') "$($service.Path): statusbar should have an aria-label"
  Assert-True ($html -match 'data-office-status-slot="primary"') "$($service.Path): statusbar is missing primary status slot"
  Assert-True ($html -match 'data-office-status-slot="secondary"') "$($service.Path): statusbar is missing secondary status slot"
  Assert-True ([regex]::Matches($html, 'data-office-end-session').Count -eq 1) "$($service.Path): File menu must contain exactly one end-session command"
  Assert-True ($html -match 'class="[^"]*\boffice-workspace-focusable\b[^"]*"') "$($service.Path): workspace is missing office-workspace-focusable class"
  Assert-True ($html -match 'office-workspace-focusable[^>]*tabindex="0"|tabindex="0"[^>]*office-workspace-focusable') "$($service.Path): focusable workspace should have tabindex=0"
  Assert-True ($html -match 'class="[^"]*\bmodal(?:-overlay)?\b[^"]*"') "$($service.Path): expected at least one modal surface for standard behavior checks"
  Assert-CommandOrder $html $service.Path
  Assert-MenuToolbarCommandParity $service $html
  $actionSource = Get-ServiceActionSource $service
  Assert-SaveCommandContract $service $html $actionSource
  Assert-CommandAdapterContract $service
  Assert-FilePickerContract $service

  foreach ($menuKey in $service.Menu) {
    Assert-True ($html -match "data-menu=""$menuKey""") "$($service.Path): expected menu key is missing: $menuKey"
  }

  $markupActions = Get-RegexGroupValues $html 'data-action="([^"]+)"'
  if ($markupActions.Count -gt 0) {
    $handledActions = Get-RegexGroupValues $actionSource 'case\s+[''"]([^''"]+)[''"]'
    foreach ($action in $markupActions) {
      Assert-True ($handledActions -contains $action) "$($service.Path): data-action has no dispatcher case: $action"
    }
  }

  Assert-True ($html -notmatch '\son(?:click|keydown|mousedown|change)=') "$($service.Path): inline event handlers should stay migrated to data attributes and JS bindings"
  Assert-True ($html -notmatch '\sstyle=') "$($service.Path): inline styles should stay migrated to CSS classes"

  $externalMatches = [regex]::Matches($html, '<(?:script|link|img|source)\b[^>]*(?:src|href)="https?://')
  if ($externalMatches.Count -gt 0) {
    Add-Warning "$($service.Path): external resources are still present ($($externalMatches.Count)); offline hardening is a later migration step."
  }
}

$serviceScriptFiles = Get-ChildItem -Path ($services | ForEach-Object { Join-Path $Root $_.Path }) -Recurse -File -Include '*.js'
foreach ($scriptFile in $serviceScriptFiles) {
  $relativePath = $scriptFile.FullName.Substring($Root.Length).TrimStart('\', '/').Replace('\', '/')
  $content = Get-Content -Raw -Encoding UTF8 $scriptFile.FullName
  Assert-True ($content -notmatch '\.onclick\s*=') "${relativePath}: use addEventListener instead of assigning .onclick"
}

$runtimeFiles = @(
  'paint/js/ui.js',
  'paint/js/app.js',
  'paint/js/runtime.js',
  'vector/js/ui.js',
  'vector/js/app.js',
  'vector/js/runtime.js',
  'tables/js/addressing.js',
  'tables/js/app.js',
  'tables/js/core.js',
  'tables/js/formula-engine.js',
  'tables/js/formula-functions.js',
  'tables/js/formula-help.js',
  'tables/js/formula-parser.js',
  'tables/js/formula-references.js',
  'tables/js/model.js',
  'tables/js/named-ranges.js',
  'tables/js/chart-model.js',
  'tables/js/merge-model.js',
  'tables/js/layout-model.js',
  'tables/js/row-heights.js',
  'tables/js/find.js',
  'tables/js/charts.js',
  'tables/js/xlsx-charts.js',
  'tables/js/storage.js',
  'tables/js/ui.js',
  'tables/js/grid.js',
  'tables/js/runtime.js',
  'tables/js/state.js',
  'tables/js/workbook.js',
  'slides/js/animation-dialog.js',
  'slides/js/animations.js',
  'slides/js/app.js',
  'slides/js/chart-controller.js',
  'slides/js/chart-element.js',
  'slides/js/element-rendering.js',
  'slides/js/image-geometry.js',
  'slides/js/modal-ui.js',
  'slides/js/object-commands.js',
  'slides/js/presentation-design.js',
  'slides/js/present-tools.js',
  'slides/js/pptx-export.js',
  'slides/js/pptx-import.js',
  'slides/js/project.js',
  'slides/js/runtime.js',
  'slides/js/slide-list.js',
  'slides/js/stage-interactions.js',
  'slides/js/stage-renderer.js',
  'slides/js/table-controller.js',
  'slides/js/table-element.js',
  'slides/js/find-dialog.js',
  'slides/js/text-find.js',
  'slides/js/text-list.js',
  'slides/js/text-scripts.js',
  'text/js/app.js',
  'text/js/runtime.js'
)

foreach ($runtimeFile in $runtimeFiles) {
  $fullPath = Join-Path $Root $runtimeFile
  if (-not (Test-Path $fullPath)) { continue }
  $content = Get-Content -Raw -Encoding UTF8 $fullPath
  Assert-True ($content -notmatch '\bshowAlert\b') "${runtimeFile}: legacy showAlert API should be renamed to modal semantics"
  Assert-True ($content -notmatch '\balertModal\b') "${runtimeFile}: legacy alertModal API should be renamed to modal semantics"
  Assert-True ($content -notmatch '\bshowTextPrompt\b') "${runtimeFile}: legacy showTextPrompt API should be renamed to modal semantics"
  Assert-True ($content -notmatch "confirmText\s*=\s*'Так'") "${runtimeFile}: confirm modal defaults should use specific actions, not Так"
}

$printSafetyFiles = @(
  'paint/js/app.js',
  'vector/js/app.js',
  'slides/js/export.js',
  'slides/js/app.js'
)

foreach ($printSafetyFile in $printSafetyFiles) {
  $fullPath = Join-Path $Root $printSafetyFile
  if (-not (Test-Path $fullPath)) { continue }
  $content = Get-Content -Raw -Encoding UTF8 $fullPath
  Assert-True ($content -notmatch '\.document\.write\(`<!DOCTYPE html') "${printSafetyFile}: print windows should build DOM nodes instead of injecting raw HTML templates"
}

$modalMarkupFiles = @(
  'tables/index.html',
  'paint/index.html',
  'vector/index.html',
  'slides/index.html',
  'text/index.html'
)

foreach ($modalMarkupFile in $modalMarkupFiles) {
  $fullPath = Join-Path $Root $modalMarkupFile
  if (-not (Test-Path $fullPath)) { continue }
  $content = Get-Content -Raw -Encoding UTF8 $fullPath
  Assert-True ($content -notmatch '>Так</button>') "${modalMarkupFile}: modal buttons should use specific action labels, not Так"
  Assert-True ($content -notmatch '>Ні</button>') "${modalMarkupFile}: modal buttons should use Скасувати instead of Ні"
}

$slidesIndexPath = Join-Path $Root 'slides/index.html'
if (Test-Path $slidesIndexPath) {
  $slidesHtml = Get-Content -Raw -Encoding UTF8 $slidesIndexPath
  Assert-True ($slidesHtml -match 'type="module"\s+src="js/runtime\.js"|src="js/runtime\.js"\s+type="module"') "slides/index.html: should load runtime.js as the module entrypoint"
  Assert-True ($slidesHtml -notmatch 'src="js/app\.js"') "slides/index.html: should not load source app.js directly while runtime.js stays the stable entrypoint"
  Assert-True ($slidesHtml -notmatch 'vendor/pptxgenjs/pptxgen\.bundle\.js') "slides/index.html: PPTX bundle should be lazy-loaded instead of delaying editor boot"
}

$slidesPptxExportPath = Join-Path $Root 'slides/js/pptx-export.js'
if (Test-Path $slidesPptxExportPath) {
  $slidesPptxExport = Get-Content -Raw -Encoding UTF8 $slidesPptxExportPath
  Assert-True ($slidesPptxExport -match 'export function buildPptxPresentation\(') "slides/js/pptx-export.js: should expose a testable PPTX builder"
  Assert-True ($slidesPptxExport -match 'export function loadPptxLibrary\(') "slides/js/pptx-export.js: should lazy-load the vendored PPTX bundle"
  Assert-True ($slidesPptxExport -match 'export async function exportPresentationPptx\(') "slides/js/pptx-export.js: should own PPTX file writing"
  Assert-True ($slidesPptxExport -match 'normalizeTable\(') "slides/js/pptx-export.js: should export normalized table data"
  Assert-True ($slidesPptxExport -match 'normalizeChart\(') "slides/js/pptx-export.js: should export normalized chart data"
}

$slidesRuntimePath = Join-Path $Root 'slides/js/runtime.js'
if (Test-Path $slidesRuntimePath) {
  $slidesRuntime = Get-Content -Raw -Encoding UTF8 $slidesRuntimePath
  Assert-True ($slidesRuntime -match "import\s+['""]\.\/app\.js['""]") "slides/js/runtime.js: should be a thin wrapper that imports app.js"
  Assert-True ($slidesRuntime -notmatch "document\.addEventListener\('DOMContentLoaded',\s*boot\)") "slides/js/runtime.js: runtime wrapper should not duplicate application boot logic"
}

$slidesProjectPath = Join-Path $Root 'slides/js/project.js'
if (Test-Path $slidesProjectPath) {
  $slidesProject = Get-Content -Raw -Encoding UTF8 $slidesProjectPath
  foreach ($projectFunction in @('normalizeElement', 'normalizePresentation', 'normalizeAction', 'normalizeSlideActions', 'parsePresentationText', 'savePresentationFile', 'slugify')) {
    Assert-True ($slidesProject -match "export function $projectFunction\(") "slides/js/project.js: should own $projectFunction"
  }
}

# Click action in presentation: declarative allowlist without code strings, both menus, presentation-only snapshot, honest PPTX warning.
$slidesConstantsPath = Join-Path $Root 'slides/js/constants.js'
$slidesAppPath = Join-Path $Root 'slides/js/app.js'
$slidesExportPath = Join-Path $Root 'slides/js/export.js'
if ((Test-Path $slidesConstantsPath) -and (Test-Path $slidesAppPath) -and (Test-Path $slidesExportPath) -and (Test-Path $slidesIndexPath) -and (Test-Path $slidesPptxExportPath)) {
  $slidesConstants = Get-Content -Raw -Encoding UTF8 $slidesConstantsPath
  $slidesAppSource = Get-Content -Raw -Encoding UTF8 $slidesAppPath
  $slidesExportSource = Get-Content -Raw -Encoding UTF8 $slidesExportPath
  Assert-True ($slidesConstants -match "export const ELEMENT_ACTION_KINDS = \['show', 'hide', 'toggle'\];") "slides/js/constants.js: click actions should use the show/hide/toggle allowlist"
  Assert-True ([regex]::Matches($slidesHtml, 'data-(context-)?action="edit-action"').Count -eq 2) "slides/index.html: click action should be available from the Insert menu and the object context menu"
  Assert-True ($slidesAppSource -match "case 'edit-action': showActionModal\(\)") "slides/js/app.js: edit-action should open the click action dialog"
  Assert-True ($slidesExportSource -match 'export function createSlideSnapshot\(slide, \{ presentation = false \} = \{\}\)') "slides/js/export.js: only the presentation snapshot should hide start-hidden objects and expose triggers"
  Assert-True ($slidesAppSource -match 'createSlideSnapshot\(slide, \{ presentation: true \}\)') "slides/js/app.js: presentation should render the interactive snapshot"
  Assert-True ($slidesAppSource -notmatch '\bnew Function\(|\beval\(') "slides/js/app.js: click actions must not execute code strings"
  Assert-True ($slidesPptxExport -match 'element\.action \|\| element\.startHidden') "slides/js/pptx-export.js: should warn when click actions cannot be exported"
}

# PPTX Import Lite pilot: dependency-free adapter with ZIP/XML limits, no resource loading, explicit user choice before replacing the document.
$slidesPptxImportPath = Join-Path $Root 'slides/js/pptx-import.js'
if ((Test-Path $slidesPptxImportPath) -and (Test-Path $slidesAppPath) -and (Test-Path $slidesIndexPath)) {
  $slidesPptxImport = Get-Content -Raw -Encoding UTF8 $slidesPptxImportPath
  $slidesAppForImport = Get-Content -Raw -Encoding UTF8 $slidesAppPath
  Assert-True ($slidesPptxImport -match 'export async function importPptxArrayBuffer\(') "slides/js/pptx-import.js: should expose a testable import adapter"
  Assert-True ($slidesPptxImport -match 'export const PPTX_IMPORT_LIMITS') "slides/js/pptx-import.js: should declare explicit ZIP and XML limits"
  Assert-True ($slidesPptxImport -match "new DecompressionStream\('deflate-raw'\)") "slides/js/pptx-import.js: should inflate ZIP entries natively under a byte limit"
  Assert-True ($slidesPptxImport -match '<!DOCTYPE\|<!ENTITY') "slides/js/pptx-import.js: should reject DTD and entity declarations"
  Assert-True ($slidesPptxImport -notmatch '\bfetch\(|XMLHttpRequest|new Image\(|\.src\s*=') "slides/js/pptx-import.js: import must not load external resources"
  Assert-True ($slidesPptxImport -notmatch "from '\.\./\.\./vendor/") "slides/js/pptx-import.js: pilot must not depend on vendored libraries"
  Assert-True ($slidesAppForImport -match "import\('\./pptx-import\.js'\)") "slides/js/app.js: PPTX import adapter should be loaded on demand"
  Assert-True ($slidesAppForImport -match 'replacePresentation\(presentation, \{ statusText') "slides/js/app.js: imported PPTX should replace the document only through the confirmed rollback path"
  Assert-True (($slidesHtml -match 'data-action="import-pptx"') -and ($slidesHtml -match 'id="pptxFileInput"[^>]*accept="\.pptx')) "slides/index.html: File menu should offer the PPTX import pilot with a .pptx picker"
}

$slidesHistoryPath = Join-Path $Root 'slides/js/history.js'
if (Test-Path $slidesHistoryPath) {
  $slidesHistory = Get-Content -Raw -Encoding UTF8 $slidesHistoryPath
  Assert-True ($slidesHistory -notmatch 'deepClone\(serializePresentation\(\)\)') "slides/js/history.js: serializePresentation already returns a detached snapshot and must not be cloned twice"
  # E1: бюджет пам'яті undo+redo і знімки як байти однієї серіалізації.
  Assert-True ($slidesHistory -match 'HISTORY_BUDGET_BYTES' -and $slidesHistory -match 'HISTORY_HEAP_SHARE') "slides/js/history.js: undo/redo history must respect the memory budget from constants.js"
  Assert-True ($slidesHistory -match 'function enforceBudget\(' -and $slidesHistory -match 'enforceBudget\(state\.redoStack\)' -and $slidesHistory -match 'enforceBudget\(state\.undoStack\)') "slides/js/history.js: commit, undo and redo must all enforce the history budget"
  Assert-True ($slidesHistory -match 'const snapshotBytes = new WeakMap\(\)' -and $slidesHistory -match 'pendingJson\.delete\(snapshot\)') "slides/js/history.js: snapshots must come from one serialization and must not keep their JSON in the stacks"
}
$slidesAppForHistory = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'slides/js/app.js')
Assert-True ($slidesAppForHistory -notmatch 'deepClone\(state\.(?:undo|redo)Stack\)') "slides/js/app.js: history stacks are immutable; cloning them through JSON exceeds the V8 string limit on photo decks"

$slidesElementRenderingPath = Join-Path $Root 'slides/js/element-rendering.js'
if (Test-Path $slidesElementRenderingPath) {
  $slidesElementRendering = Get-Content -Raw -Encoding UTF8 $slidesElementRenderingPath
  foreach ($renderFunction in @('appendShapeGraphic', 'applyTextVisualStyles')) {
    Assert-True ($slidesElementRendering -match "export function $renderFunction\(") "slides/js/element-rendering.js: should own $renderFunction"
  }
}

$slidesImageGeometryPath = Join-Path $Root 'slides/js/image-geometry.js'
if (Test-Path $slidesImageGeometryPath) {
  $slidesImageGeometry = Get-Content -Raw -Encoding UTF8 $slidesImageGeometryPath
  foreach ($geometryFunction in @('getCropFractions', 'getCropGeometry')) {
    Assert-True ($slidesImageGeometry -match "export function $geometryFunction\(") "slides/js/image-geometry.js: should own $geometryFunction"
  }
}

$slidesPresentationDesignPath = Join-Path $Root 'slides/js/presentation-design.js'
if (Test-Path $slidesPresentationDesignPath) {
  $slidesPresentationDesign = Get-Content -Raw -Encoding UTF8 $slidesPresentationDesignPath
  foreach ($designFunction in @('getTheme', 'applyThemeToPresentation', 'applyLayoutToSlide')) {
    Assert-True ($slidesPresentationDesign -match "export function $designFunction\(") "slides/js/presentation-design.js: should own $designFunction"
  }
}

$slidesObjectCommandsPath = Join-Path $Root 'slides/js/object-commands.js'
if (Test-Path $slidesObjectCommandsPath) {
  $slidesObjectCommands = Get-Content -Raw -Encoding UTF8 $slidesObjectCommandsPath
  foreach ($objectCommand in @('groupElements', 'ungroupElements', 'remapGroupIds', 'createSelectionUnits', 'alignSelectionUnits', 'distributeSelectionUnits')) {
    Assert-True ($slidesObjectCommands -match "export function $objectCommand\(") "slides/js/object-commands.js: should own $objectCommand"
  }
}

$slidesModalUiPath = Join-Path $Root 'slides/js/modal-ui.js'
if (Test-Path $slidesModalUiPath) {
  $slidesModalUi = Get-Content -Raw -Encoding UTF8 $slidesModalUiPath
  foreach ($modalUiFunction in @('closeModal', 'showConfirmModal', 'showInfoModal', 'showModal')) {
    Assert-True ($slidesModalUi -match "export function $modalUiFunction\(") "slides/js/modal-ui.js: should own $modalUiFunction"
  }
}

$slidesSlideListPath = Join-Path $Root 'slides/js/slide-list.js'
if (Test-Path $slidesSlideListPath) {
  $slidesSlideList = Get-Content -Raw -Encoding UTF8 $slidesSlideListPath
  Assert-True ($slidesSlideList -match 'export function renderSlideList\(') "slides/js/slide-list.js: should own slide list rendering"
  foreach ($slideListFunction in @('reorderSlides', 'moveSlideById', 'makeMiniAction')) {
    Assert-True ($slidesSlideList -match "function $slideListFunction\(") "slides/js/slide-list.js: should keep $slideListFunction inside the slide list layer"
  }
}

$slidesStageRendererPath = Join-Path $Root 'slides/js/stage-renderer.js'
if (Test-Path $slidesStageRendererPath) {
  $slidesStageRenderer = Get-Content -Raw -Encoding UTF8 $slidesStageRendererPath
  Assert-True ($slidesStageRenderer -match 'export function renderStage\(') "slides/js/stage-renderer.js: should own stage rendering"
  Assert-True ($slidesStageRenderer -match 'export function syncSelectionUi\(') "slides/js/stage-renderer.js: should own stage selection DOM sync"
  foreach ($stageRendererFunction in @('renderElementNode', 'createTextNode', 'createShapeNode', 'createHandles', 'applyTextStylesToNode')) {
    Assert-True ($slidesStageRenderer -match "function $stageRendererFunction\(") "slides/js/stage-renderer.js: should keep $stageRendererFunction inside the stage renderer layer"
  }
}

$slidesStageInteractionsPath = Join-Path $Root 'slides/js/stage-interactions.js'
if (Test-Path $slidesStageInteractionsPath) {
  $slidesStageInteractions = Get-Content -Raw -Encoding UTF8 $slidesStageInteractionsPath
  foreach ($stageInteractionFunction in @('bindStage', 'getStagePoint', 'onElementPointerDown', 'onHandlePointerDown', 'onStagePointerMove', 'onStagePointerUp')) {
    Assert-True ($slidesStageInteractions -match "export function $stageInteractionFunction\(") "slides/js/stage-interactions.js: should own $stageInteractionFunction"
  }
  Assert-True ($slidesStageInteractions -match 'const pointer\s*=') "slides/js/stage-interactions.js: should own pointer interaction state"
}

$slidesTableControllerPath = Join-Path $Root 'slides/js/table-controller.js'
if (Test-Path $slidesTableControllerPath) {
  $slidesTableController = Get-Content -Raw -Encoding UTF8 $slidesTableControllerPath
  Assert-True ($slidesTableController -match 'export function createTableController\(') "slides/js/table-controller.js: should expose the table orchestration boundary"
  foreach ($tableControllerFunction in @('selectCell', 'navigateCell', 'showTableModal', 'changeStructure', 'copySelectedRange', 'pasteCopiedRange', 'mergeSelectedCells', 'splitActiveCell')) {
    Assert-True ($slidesTableController -match "function $tableControllerFunction\(") "slides/js/table-controller.js: should own $tableControllerFunction"
  }
}

$slidesChartControllerPath = Join-Path $Root 'slides/js/chart-controller.js'
if (Test-Path $slidesChartControllerPath) {
  $slidesChartController = Get-Content -Raw -Encoding UTF8 $slidesChartControllerPath
  Assert-True ($slidesChartController -match 'export function createChartController\(') "slides/js/chart-controller.js: should expose the chart orchestration boundary"
  Assert-True ($slidesChartController -match 'function showChartModal\(') "slides/js/chart-controller.js: should own chart modal orchestration"
}

$paintIndexPath = Join-Path $Root 'paint/index.html'
if (Test-Path $paintIndexPath) {
  $paintHtml = Get-Content -Raw -Encoding UTF8 $paintIndexPath
  Assert-True ($paintHtml -match 'src="js/app\.js"') "paint/index.html: should load js/app.js as the local boot layer"
  Assert-True ($paintHtml -match 'src="js/runtime\.js"') "paint/index.html: should load js/runtime.js as the runtime entrypoint"
}

$paintRuntimePath = Join-Path $Root 'paint/js/runtime.js'
if (Test-Path $paintRuntimePath) {
  $paintRuntime = Get-Content -Raw -Encoding UTF8 $paintRuntimePath
  Assert-True ($paintRuntime -match 'window\.PaintApp\?\.boot\?\.') "paint/js/runtime.js: runtime should boot through PaintApp"
}

$paintAppPath = Join-Path $Root 'paint/js/app.js'
if (Test-Path $paintAppPath) {
  $paintApp = Get-Content -Raw -Encoding UTF8 $paintAppPath
  Assert-True ($paintApp -match 'window\.PaintApp\s*=') "paint/js/app.js: should expose PaintApp facade"
}

$vectorIndexPath = Join-Path $Root 'vector/index.html'
if (Test-Path $vectorIndexPath) {
  $vectorHtml = Get-Content -Raw -Encoding UTF8 $vectorIndexPath
  Assert-True ($vectorHtml -match 'src="js/app\.js"') "vector/index.html: should load js/app.js as the local boot layer"
  Assert-True ($vectorHtml -match 'src="js/runtime\.js"') "vector/index.html: should load js/runtime.js as the runtime entrypoint"
}

$vectorRuntimePath = Join-Path $Root 'vector/js/runtime.js'
if (Test-Path $vectorRuntimePath) {
  $vectorRuntime = Get-Content -Raw -Encoding UTF8 $vectorRuntimePath
  Assert-True ($vectorRuntime -match 'window\.VectorApp\?\.boot\?\.') "vector/js/runtime.js: runtime should boot through VectorApp"
}

$vectorEditorPath = Join-Path $Root 'vector/js/editor.js'
if (Test-Path $vectorEditorPath) {
  $vectorEditor = Get-Content -Raw -Encoding UTF8 $vectorEditorPath
  # PNG і друк мають відповідати перевіреному SVG: приховані об'єкти не експортуються.
  Assert-True ($vectorEditor -match 'async exportPngBlob\(\)\s*\{\s*const svgMarkup = this\.exportSvgMarkup\(\)') 'vector/js/editor.js: PNG export must render the same SVG markup as SVG export'
  Assert-True ($vectorEditor -match 'exportSvgNode\(\)[\s\S]*?\.filter\(\(obj\) => !this\.isHidden\(obj\)\)') 'vector/js/editor.js: SVG export must skip hidden objects'
}

$vectorAppPath = Join-Path $Root 'vector/js/app.js'
if (Test-Path $vectorAppPath) {
  $vectorApp = Get-Content -Raw -Encoding UTF8 $vectorAppPath
  Assert-True ($vectorApp -match 'window\.VectorApp\s*=') "vector/js/app.js: should expose VectorApp facade"
}

# Імпорт SVG (D3): окремий XML-документ замість живого DOM, відмова від DTD і небезпечного вмісту,
# явні ліміти, нормалізація моделі й заміна малюнка лише після підтвердження одним кроком undo.
$vectorSvgImportPath = Join-Path $Root 'vector/js/svg-import.js'
Assert-True (Test-Path $vectorSvgImportPath) 'vector/js/svg-import.js: SVG import adapter is required'
if (Test-Path $vectorSvgImportPath) {
  $vectorSvgImport = Get-Content -Raw -Encoding UTF8 $vectorSvgImportPath
  Assert-True ($vectorSvgImport -match "new DOMParser\(\)\.parseFromString\([^)]*'application/xml'\)") 'vector/js/svg-import.js: SVG must be parsed as a detached XML document'
  Assert-True ($vectorSvgImport -match '<!DOCTYPE\|<!ENTITY') 'vector/js/svg-import.js: DTD and entity declarations must be rejected'
  Assert-True ($vectorSvgImport -match "UNSAFE_ELEMENTS = new Set\(\['script', 'foreignobject'") 'vector/js/svg-import.js: scripts and foreignObject must be rejected'
  Assert-True ($vectorSvgImport -match "name\.startsWith\('on'\)") 'vector/js/svg-import.js: event handler attributes must be rejected'
  Assert-True ($vectorSvgImport -match 'function hasExternalUrl\(') 'vector/js/svg-import.js: external url() references must be rejected'
  Assert-True ($vectorSvgImport -match 'const SVG_LIMITS = \{') 'vector/js/svg-import.js: explicit size, element, depth and transform limits are required'
  Assert-True ($vectorSvgImport -match 'projectIo\.normalizeProject\(') 'vector/js/svg-import.js: imported objects must pass project normalization'
  Assert-True ($vectorSvgImport -notmatch '\binnerHTML\b|insertAdjacentHTML|importNode|adoptNode|appendChild|\bfetch\(|XMLHttpRequest|new Image\(') 'vector/js/svg-import.js: import must not insert nodes into the live DOM or load resources'
}
Assert-True ($vectorHtml -match 'src="js/editor\.js"></script>\s*<script src="js/svg-import\.js"></script>[\s\S]*src="js/app\.js"') 'vector/index.html: svg-import.js must load after editor.js and before app.js'
Assert-True (($vectorHtml -match 'data-action="import-svg"') -and ($vectorHtml -match 'id="svgFileInput"[^>]*accept="\.svg')) 'vector/index.html: File menu should offer SVG import with an .svg picker'
Assert-True ($vectorApp -match 'openFilePicker\?\.\(ui\.elements\.svgFileInput\)') 'vector/js/app.js: SVG import must open through the shared file picker'

# E2 UX-пілот: «Великі інструменти з підписами» — спільне налаштування shell (пристрою), а не документа.
$officeUiLargeTools = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'office-ui.js')
Assert-True ($officeUiLargeTools -match "LARGE_TOOLS_KEY = 'office_large_tools_v1'" -and $officeUiLargeTools -match 'function setLargeTools\(' -and $officeUiLargeTools -match 'toggleLargeTools') 'office-ui.js: large labeled tools must be a shared, persisted shell preference'
Assert-True ($officeUiLargeTools -match "aria-checked" -and $officeUiLargeTools -match "dataset\.officeTools = 'large'") 'office-ui.js: large tools toggles must expose aria-checked and set data-office-tools on <html>'
foreach ($largeToolsService in @('paint', 'vector')) {
  $largeToolsHtml = Get-Content -Raw -Encoding UTF8 (Join-Path $Root "$largeToolsService/index.html")
  $largeToolsApp = Get-Content -Raw -Encoding UTF8 (Join-Path $Root "$largeToolsService/js/app.js")
  $largeToolsCss = Get-Content -Raw -Encoding UTF8 (Join-Path $Root "$largeToolsService/style.css")
  Assert-True ($largeToolsHtml -match 'data-action="toggle-large-tools"[^>]*data-office-large-tools-toggle') "${largeToolsService}/index.html: View menu must offer the large labeled tools toggle"
  Assert-True ($largeToolsApp -match "'toggle-large-tools'[\s\S]{0,160}OfficeUI\?\.toggleLargeTools") "${largeToolsService}/js/app.js: the toggle must delegate to OfficeUI.toggleLargeTools"
  Assert-True ($largeToolsCss -match ':root\[data-office-tools="large"\] \.rail-btn') "${largeToolsService}/style.css: large mode must enlarge the rail tools"
}
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/run-browser-smoke.ps1')) -match 'large-tools-behavior\.html') 'run-browser-smoke.ps1: large labeled tools behavior must run as its own smoke page'

# E2: стартові документи — локальні файли редакторів у прекеші, що відкриваються тим самим шляхом, що й файли користувача.
$officeShellStarters = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'office-shell.js')
Assert-True ($officeShellStarters -match 'async function loadStarterFile\(') 'office-shell.js: starter documents must load through OfficeShell.loadStarterFile'
$swStarters = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'sw.js')
Assert-True ($swStarters -match 'webmanifest\|docx\)') 'sw.js: the Text starter .docx must be served from the cache offline'
$offlineSmokeStarters = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/offline-smoke.html')
$starterFiles = [ordered]@{
  'text' = 'text/starters/zvit-pro-sposterezhennia.docx'
  'tables' = 'tables/starters/vytraty-na-poizdku.json'
  'slides' = 'slides/starters/moia-prezentatsiia.artslides.json'
  'paint' = 'paint/starters/malyunok-z-fihur.malyunok.json'
  'vector' = 'vector/starters/lystivka.json'
  'flowcharts' = 'flowcharts/starters/chy-braty-parasolku.json'
}
foreach ($starterService in $starterFiles.Keys) {
  $starterPath = $starterFiles[$starterService]
  $starterHtml = Get-Content -Raw -Encoding UTF8 (Join-Path $Root "$starterService/index.html")
  $starterFileMenu = [regex]::Match($starterHtml, 'data-menu="file" role="menu">[\s\S]*?</div>').Value
  Assert-True (Test-Path (Join-Path $Root $starterPath)) "${starterPath}: starter document must exist"
  Assert-True ($swStarters -match [regex]::Escape("'./$starterPath'")) "sw.js: starter document must be precached: $starterPath"
  Assert-True ($offlineSmokeStarters -match [regex]::Escape("../$starterPath")) "offline-smoke.html: starter document must be checked offline: $starterPath"
  Assert-True ($starterFileMenu -match 'data-action="open-starter"') "${starterService}/index.html: File menu must offer the starter document"
}
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tables/js/workbook.js')) -notmatch 'function loadExample') 'tables/js/workbook.js: the built-in example is replaced by the starter file'
$browserSmokeStarters = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/run-browser-smoke.ps1')
Assert-True ($browserSmokeStarters -match 'starters-a-behavior\.html' -and $browserSmokeStarters -match 'starters-b-behavior\.html') 'run-browser-smoke.ps1: starter documents behavior must run as smoke pages'
Assert-True ($vectorApp -match 'pushUndo\(\);\s*restorePayload\(parsed\.payload\);') 'vector/js/app.js: imported SVG must replace the drawing as one undoable step after confirmation'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'sw.js')) -match "'\./vector/js/svg-import\.js'") 'sw.js: svg-import.js must be cached for offline use'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/run-browser-smoke.ps1')) -match 'vector-svg-import-behavior\.html') 'tests/run-browser-smoke.ps1: Vector SVG import smoke page must run'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/run-browser-smoke.ps1')) -match 'vector-grouping-behavior\.html') 'tests/run-browser-smoke.ps1: Vector grouping smoke page must run'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/run-browser-smoke.ps1')) -match 'vector-layers-behavior\.html') 'tests/run-browser-smoke.ps1: Vector layers smoke page must run'
# Скорочення звіряють клавішу через спільний помічник, інакше не працюють в українській розкладці.
foreach ($shortcutFile in @('text/js/app.js', 'tables/js/app.js', 'slides/js/app.js', 'paint/js/app.js', 'vector/js/app.js', 'flowcharts/js/keyboard-shortcuts.js')) {
  $shortcutSource = Get-Content -Raw -Encoding UTF8 (Join-Path $Root $shortcutFile)
  Assert-True ($shortcutSource -match 'OfficeUI\.shortcutKey\(' -and $shortcutSource -notmatch '\b(?:e|event)\.key\.toLowerCase\(\)') "${shortcutFile}: shortcuts must use OfficeUI.shortcutKey"
}
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/run-browser-smoke.ps1')) -match 'shortcuts-behavior\.html') 'tests/run-browser-smoke.ps1: Keyboard layout smoke page must run'

$flowchartsIndexPath = Join-Path $Root 'flowcharts/index.html'
if (Test-Path $flowchartsIndexPath) {
  $flowchartsHtml = Get-Content -Raw -Encoding UTF8 $flowchartsIndexPath
  Assert-True ($flowchartsHtml -match 'src="js/core\.js"') "flowcharts/index.html: should load js/core.js as the shared domain layer"
  Assert-True ($flowchartsHtml -match 'src="js/ui\.js"') "flowcharts/index.html: should load js/ui.js as the shared UI helper layer"
  foreach ($moduleName in @('svg-export', 'autosave', 'modals', 'editor-utils', 'status', 'colors', 'connection-selection', 'shape-selection', 'shape-arrange', 'shape-deletion', 'shape-text', 'shape-interactions', 'shape-factory', 'viewport', 'keyboard-shortcuts', 'history', 'menu-actions', 'flow-actions', 'title', 'shape-geometry', 'shape-placement', 'handles', 'mindmap', 'routing', 'connections-dom')) {
    Assert-True ($flowchartsHtml -match "src=""js/$moduleName\.js""") "flowcharts/index.html: should load js/$moduleName.js before editor.js"
    Assert-True ($flowchartsHtml -match "src=""js/$moduleName\.js""[\s\S]*src=""js/editor\.js""") "flowcharts/index.html: js/$moduleName.js must load before js/editor.js"
  }
  Assert-True ($flowchartsHtml -match 'src="js/editor\.js"') "flowcharts/index.html: should load js/editor.js as the editor implementation"
  Assert-True ($flowchartsHtml -match 'src="js/app\.js"') "flowcharts/index.html: should load js/app.js as the shell adapter layer"
  Assert-True ($flowchartsHtml -match 'src="js/runtime\.js"') "flowcharts/index.html: should load js/runtime.js as the runtime entrypoint"
  Assert-True ($flowchartsHtml -notmatch 'src="main\.js"|src="app-core\.js"|src="ui\.js"|src="flowchart-core\.js"') "flowcharts/index.html: should not load legacy root scripts after js/ migration"
}

$flowchartsAppPath = Join-Path $Root 'flowcharts/js/app.js'
if (Test-Path $flowchartsAppPath) {
  $flowchartsApp = Get-Content -Raw -Encoding UTF8 $flowchartsAppPath
  Assert-True ($flowchartsApp -match 'window\.FlowchartsApp\s*=') "flowcharts/js/app.js: should expose a stable FlowchartsApp facade"
  Assert-True ($flowchartsApp -match 'window\.FlowchartsApp\.boot\s*=') "flowcharts/js/app.js: shell adapter should expose FlowchartsApp.boot"
  Assert-True ($flowchartsApp -match 'window\.initFlowchartsEditor\?\.\(\)') "flowcharts/js/app.js: shell adapter should delegate boot to initFlowchartsEditor"
}

$flowchartsRuntimePath = Join-Path $Root 'flowcharts/js/runtime.js'
if (Test-Path $flowchartsRuntimePath) {
  $flowchartsRuntime = Get-Content -Raw -Encoding UTF8 $flowchartsRuntimePath
  Assert-True ($flowchartsRuntime -match 'window\.FlowchartsApp\?\.boot\?\.') "flowcharts/js/runtime.js: runtime should boot through the FlowchartsApp facade"
}

$flowchartsEditorPath = Join-Path $Root 'flowcharts/js/editor.js'
if (Test-Path $flowchartsEditorPath) {
  $flowchartsEditor = Get-Content -Raw -Encoding UTF8 $flowchartsEditorPath
  Assert-True ($flowchartsEditor -match 'window\.initFlowchartsEditor\s*=\s*function initFlowchartsEditor') "flowcharts/js/editor.js: editor implementation should expose initFlowchartsEditor"
  Assert-True ($flowchartsEditor -match 'Office(?:UI|Shell)\?*\.registerCommands\?*\.') "flowcharts/js/editor.js: editor implementation should register standard shell commands"
  Assert-True ($flowchartsEditor -match 'Office(?:UI|Shell)\?*\.openFilePicker\?*\.') "flowcharts/js/editor.js: editor implementation should use OfficeUI.openFilePicker or OfficeShell.openFilePicker"
}

$flowchartsModuleContracts = @{
  'flowcharts/js/autosave.js' = 'window\.FlowchartsAutosave\s*='
  'flowcharts/js/modals.js' = 'window\.FlowchartsModals\s*='
  'flowcharts/js/editor-utils.js' = 'window\.FlowchartsEditorUtils\s*='
  'flowcharts/js/status.js' = 'window\.FlowchartsStatus\s*='
  'flowcharts/js/colors.js' = 'window\.FlowchartsColors\s*='
  'flowcharts/js/connection-selection.js' = 'window\.FlowchartsConnectionSelection\s*='
  'flowcharts/js/shape-selection.js' = 'window\.FlowchartsShapeSelection\s*='
  'flowcharts/js/shape-arrange.js' = 'window\.FlowchartsShapeArrange\s*='
  'flowcharts/js/mermaid.js' = 'window\.FlowchartsMermaid\s*='
  'flowcharts/js/shape-deletion.js' = 'window\.FlowchartsShapeDeletion\s*='
  'flowcharts/js/shape-text.js' = 'window\.FlowchartsShapeText\s*='
  'flowcharts/js/shape-interactions.js' = 'window\.FlowchartsShapeInteractions\s*='
  'flowcharts/js/shape-factory.js' = 'window\.FlowchartsShapeFactory\s*='
  'flowcharts/js/viewport.js' = 'window\.FlowchartsViewport\s*='
  'flowcharts/js/keyboard-shortcuts.js' = 'window\.FlowchartsKeyboardShortcuts\s*='
  'flowcharts/js/history.js' = 'window\.FlowchartsHistory\s*='
  'flowcharts/js/menu-actions.js' = 'window\.FlowchartsMenuActions\s*='
  'flowcharts/js/flow-actions.js' = 'window\.FlowchartsFlowActions\s*='
  'flowcharts/js/title.js' = 'window\.FlowchartsTitle\s*='
  'flowcharts/js/shape-geometry.js' = 'window\.FlowchartsShapeGeometry\s*='
  'flowcharts/js/shape-placement.js' = 'window\.FlowchartsShapePlacement\s*='
  'flowcharts/js/handles.js' = 'window\.FlowchartsHandles\s*='
  'flowcharts/js/walkthrough.js' = 'window\.FlowchartsWalkthrough\s*='
  'flowcharts/js/mindmap.js' = 'window\.FlowchartsMindMap\s*='
  'flowcharts/js/routing.js' = 'window\.FlowchartsRouting\s*='
  'flowcharts/js/connections-dom.js' = 'window\.FlowchartsConnectionsDom\s*='
  'flowcharts/js/svg-export.js' = 'root\.FlowchartsSvgExport\s*='
}
foreach ($modulePath in $flowchartsModuleContracts.Keys) {
  $fullPath = Join-Path $Root $modulePath
  Assert-True (Test-Path $fullPath) "flowcharts: expected local module file: $modulePath"
  if (Test-Path $fullPath) {
    $moduleSource = Get-Content -Raw -Encoding UTF8 $fullPath
    Assert-True ($moduleSource -match $flowchartsModuleContracts[$modulePath]) "${modulePath}: should expose its Flowcharts module namespace"
  }
}

# E2: вирівнювання й розподіл кількох вибраних блоків — за видимими межами й одним кроком undo.
$flowchartsArrangePath = Join-Path $Root 'flowcharts/js/shape-arrange.js'
if ((Test-Path $flowchartsArrangePath) -and (Test-Path $flowchartsIndexPath)) {
  $flowchartsArrange = Get-Content -Raw -Encoding UTF8 $flowchartsArrangePath
  $flowchartsMenuActions = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'flowcharts/js/menu-actions.js')
  $flowchartsShortcuts = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'flowcharts/js/keyboard-shortcuts.js')
  $flowchartsSelection = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'flowcharts/js/shape-selection.js')
  Assert-True ($flowchartsArrange -match 'function visualBox\(' -and $flowchartsArrange -match 'function computeArrangement\(') "flowcharts/js/shape-arrange.js: alignment must use visible shape bounds"
  Assert-True ([regex]::Matches($flowchartsArrange, 'saveSnapshot\?\.\(\)').Count -eq 1) "flowcharts/js/shape-arrange.js: one arrange command must take exactly one undo snapshot"
  Assert-True ($flowchartsSelection -match 'function toggleShapeSelection\(' -and $flowchartsSelection -match 'function getSelectedShapes\(') "flowcharts/js/shape-selection.js: blocks must support multi-selection"
  Assert-True ($flowchartsShortcuts -match "key === 'a'") "flowcharts/js/keyboard-shortcuts.js: Ctrl+A must select all blocks"
  $browserSmokeRunner = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/run-browser-smoke.ps1')
  Assert-True ((Test-Path (Join-Path $Root 'tests/flowcharts-arrange-behavior.html')) -and $browserSmokeRunner -match 'flowcharts-arrange-behavior\.html') "run-browser-smoke.ps1: Flowcharts align/distribute behavior must run as its own smoke page"
  foreach ($arrangeAction in @('select-all-shapes', 'align-left', 'align-center', 'align-right', 'align-top', 'align-middle', 'align-bottom', 'distribute-horizontal', 'distribute-vertical')) {
    Assert-True ($flowchartsHtml -match "data-action=""$arrangeAction""") "flowcharts/index.html: Edit menu must expose $arrangeAction"
    Assert-True ($flowchartsMenuActions -match "'$arrangeAction'") "flowcharts/js/menu-actions.js: must dispatch $arrangeAction"
  }
}

$tablesIndexPath = Join-Path $Root 'tables/index.html'
if (Test-Path $tablesIndexPath) {
  $tablesHtml = Get-Content -Raw -Encoding UTF8 $tablesIndexPath
  foreach ($tablesCoreModule in @('addressing', 'model', 'storage', 'formula-parser', 'formula-references', 'formula-functions', 'formula-engine', 'core')) {
    Assert-True ($tablesHtml -match "src=""js/$tablesCoreModule\.js""") "tables/index.html: should load js/$tablesCoreModule.js as part of the split core layer"
  }
  Assert-True ($tablesHtml -match 'src="js/addressing\.js"[\s\S]*src="js/model\.js"[\s\S]*src="js/storage\.js"[\s\S]*src="js/formula-parser\.js"[\s\S]*src="js/formula-references\.js"[\s\S]*src="js/formula-functions\.js"[\s\S]*src="js/formula-engine\.js"[\s\S]*src="js/core\.js"[\s\S]*src="js/state\.js"') "tables/index.html: split core modules should load before state.js in dependency order"
  Assert-True ($tablesHtml -match 'src="js/state\.js"') "tables/index.html: should load js/state.js as the UI state layer"
  Assert-True ($tablesHtml -match 'src="js/column-sizing\.js"') "tables/index.html: should load js/column-sizing.js as the column sizing layer"
  Assert-True ($tablesHtml -match 'src="js/state\.js"[\s\S]*src="js/column-sizing\.js"[\s\S]*src="js/formula-bar\.js"') "tables/index.html: js/column-sizing.js should load after state.js and before formula-bar.js"
  Assert-True ($tablesHtml -match 'src="js/formula-bar\.js"') "tables/index.html: should load js/formula-bar.js as the formula bar layer"
  Assert-True ($tablesHtml -match 'src="js/grid-viewport\.js"') "tables/index.html: should load js/grid-viewport.js"
  Assert-True ($tablesHtml -match 'src="js/formula-bar\.js"[\s\S]*src="js/grid-viewport\.js"[\s\S]*src="js/grid\.js"') "tables/index.html: viewport policy must load immediately before grid.js"
  Assert-True ($tablesHtml -match 'src="js/column-sizing\.js"[\s\S]*src="js/formula-bar\.js"[\s\S]*src="js/grid\.js"') "tables/index.html: js/formula-bar.js should load after column-sizing.js and before grid.js"
  Assert-True ($tablesHtml -match 'src="js/clipboard\.js"') "tables/index.html: should load js/clipboard.js as the clipboard layer"
  Assert-True ($tablesHtml -match 'src="js/grid\.js"[\s\S]*src="js/clipboard\.js"[\s\S]*src="js/structure\.js"') "tables/index.html: js/clipboard.js should load after grid.js and before structure.js"
  Assert-True ($tablesHtml -match 'src="js/selection-actions\.js"') "tables/index.html: should load js/selection-actions.js as the selection command layer"
  Assert-True ($tablesHtml -match 'src="js/clipboard\.js"[\s\S]*src="js/selection-actions\.js"[\s\S]*src="js/structure\.js"') "tables/index.html: js/selection-actions.js should load after clipboard.js and before structure.js"
  Assert-True ($tablesHtml -match 'src="js/formatting\.js"') "tables/index.html: should load js/formatting.js as the formatting layer"
  Assert-True ($tablesHtml -match 'src="js/selection-actions\.js"[\s\S]*src="js/formatting\.js"[\s\S]*src="js/structure\.js"') "tables/index.html: js/formatting.js should load after selection-actions.js and before structure.js"
  Assert-True ($tablesHtml -match 'src="js/structure\.js"') "tables/index.html: should load js/structure.js as the sheet structure layer"
  Assert-True ($tablesHtml -match 'src="js/grid\.js"[\s\S]*src="js/structure\.js"[\s\S]*src="js/workbook\.js"') "tables/index.html: js/structure.js should load after grid.js and before workbook.js"
  Assert-True ($tablesHtml -match 'src="js/charts\.js"') "tables/index.html: should load js/charts.js as the chart layer"
  Assert-True ($tablesHtml -match 'src="js/workbook\.js"[\s\S]*src="js/charts\.js"[\s\S]*src="js/ui\.js"') "tables/index.html: js/charts.js should load after workbook.js and before ui.js"
  foreach ($tablesUiModule in @('sorting', 'workbook-file', 'xlsx-charts', 'xlsx-file', 'view-options', 'cell-format-ui')) {
    Assert-True ($tablesHtml -match "src=""js/$tablesUiModule\.js""") "tables/index.html: should load js/$tablesUiModule.js as a UI sublayer"
    Assert-True ($tablesHtml -match "src=""js/ui\.js""[\s\S]*src=""js/$tablesUiModule\.js""[\s\S]*src=""js/calculation\.js""") "tables/index.html: js/$tablesUiModule.js should load after ui.js and before calculation.js"
  }
  Assert-True ($tablesHtml -match 'src="js/calculation\.js"') "tables/index.html: should load js/calculation.js as the calculation layer"
  Assert-True ($tablesHtml -match 'src="js/ui\.js"[\s\S]*src="js/calculation\.js"[\s\S]*src="js/app\.js"') "tables/index.html: js/calculation.js should load after ui.js and before app.js"
  Assert-True ($tablesHtml -match 'src="js/app\.js"') "tables/index.html: should load js/app.js as the boot and command layer"
  Assert-True ($tablesHtml -match 'src="js/runtime\.js"') "tables/index.html: should load js/runtime.js as the runtime entrypoint"
  Assert-True ($tablesHtml -notmatch 'src="logic\.js"|src="js/app-core\.js"|src="js/main\.js"') "tables/index.html: should not load legacy table script names after js/ migration"
}

$tablesAddressingPath = Join-Path $Root 'tables/js/addressing.js'
if (Test-Path $tablesAddressingPath) {
  $tablesAddressing = Get-Content -Raw -Encoding UTF8 $tablesAddressingPath
  Assert-True ($tablesAddressing -match 'window\.TablesAddressing\s*=') "tables/js/addressing.js: should expose a stable TablesAddressing namespace"
  foreach ($addressingFunction in @('buildCols', 'colToIndex', 'expandRange', 'indexToCol', 'shiftFormulaRefs')) {
    Assert-True ($tablesAddressing -match "function $addressingFunction\(") "tables/js/addressing.js: should own $addressingFunction"
  }
}

$tablesModelPath = Join-Path $Root 'tables/js/model.js'
if (Test-Path $tablesModelPath) {
  $tablesModel = Get-Content -Raw -Encoding UTF8 $tablesModelPath
  Assert-True ($tablesModel -match 'window\.TablesModel\s*=') "tables/js/model.js: should expose a stable TablesModel namespace"
  foreach ($modelBinding in @('DEFAULT_ROWS', 'DEFAULT_COL_COUNT', 'ROWS', 'COL_COUNT', 'cellData', 'cellStyles', 'colWidths')) {
    Assert-True ($tablesModel -match "\b$modelBinding\b") "tables/js/model.js: should own shared model binding $modelBinding"
  }
  Assert-True ($tablesModel -match 'function setGridSize\(') "tables/js/model.js: should own setGridSize"
  Assert-True ($tablesModel -match "window\.TablesChartModel,\s*'normalizeSheetCharts'" -and $tablesModel -match "window\.TablesMergeModel,\s*'normalizeSheetMerges'") "tables/js/model.js: sheet features should use explicit module namespaces instead of implicit globals"
}

$tablesStoragePath = Join-Path $Root 'tables/js/storage.js'
if (Test-Path $tablesStoragePath) {
  $tablesStorage = Get-Content -Raw -Encoding UTF8 $tablesStoragePath
  Assert-True ($tablesStorage -match 'window\.TablesStorage\s*=') "tables/js/storage.js: should expose a stable TablesStorage namespace"
  foreach ($storageFunction in @('loadStateFromStorage', 'persistStateToStorage', 'flushStateToStorage', 'clearStateFromStorage', 'safeGetItem', 'safeParseJSON', 'safeSetItem')) {
    Assert-True ($tablesStorage -match "function $storageFunction\(") "tables/js/storage.js: should own $storageFunction"
  }
  Assert-True ($tablesStorage -match "createDraftStore\(\{[\s\S]*app:\s*'tables'") "tables/js/storage.js: persistence must use the shared Tables draft store"
  Assert-True ($tablesStorage -match 'STORAGE_DEBOUNCE_MS\s*=\s*250') "tables/js/storage.js: persistence debounce must be 250 ms"
}

$xlsxAdapterPath = Join-Path $Root 'tables/js/xlsx-file.js'
if (Test-Path $xlsxAdapterPath) {
  $xlsxAdapter = Get-Content -Raw -Encoding UTF8 $xlsxAdapterPath
  Assert-True ($xlsxAdapter -match 'root\.TablesXlsxFile\s*=') 'tables/js/xlsx-file.js: should expose TablesXlsxFile'
  Assert-True ($xlsxAdapter -match 'DecompressionStream') 'tables/js/xlsx-file.js: should decompress locally in the browser'
  # Blob.stream() читається поза подіями сторінки: headless smoke під virtual-time-budget знімав DOM до кінця імпорту.
  Assert-True ($xlsxAdapter -notmatch 'Blob\([^)]*\)\.stream\(\)') 'tables/js/xlsx-file.js: should feed DecompressionStream from bytes, not Blob.stream()'
  Assert-True ($xlsxAdapter -notmatch 'https?://[^"'']+\.js') 'tables/js/xlsx-file.js: must not load a CDN dependency'
}

$flowchartsSvgPath = Join-Path $Root 'flowcharts/js/svg-export.js'
if (Test-Path $flowchartsSvgPath) {
  $flowchartsSvg = Get-Content -Raw -Encoding UTF8 $flowchartsSvgPath
  Assert-True ($flowchartsSvg -match 'root\.FlowchartsSvgExport\s*=') 'flowcharts/js/svg-export.js: should expose FlowchartsSvgExport'
  Assert-True ($flowchartsSvg -notmatch 'foreignObject') 'flowcharts/js/svg-export.js: must use native SVG text instead of foreignObject'
  Assert-True ($flowchartsSvg -match '\.textContent\s*=') 'flowcharts/js/svg-export.js: should assign untrusted labels with textContent'
}

$tablesViewportPath = Join-Path $Root 'tables/js/grid-viewport.js'
if (Test-Path $tablesViewportPath) {
  $tablesViewport = Get-Content -Raw -Encoding UTF8 $tablesViewportPath
  Assert-True ($tablesViewport -match 'window\.TablesGridViewport|const TablesGridViewport\s*=') "tables/js/grid-viewport.js: should expose a viewport contract"
  Assert-True ($tablesViewport -match 'ROW_OVERSCAN\s*=\s*5') "tables/js/grid-viewport.js: row overscan must be 5"
  Assert-True ($tablesViewport -match 'COL_OVERSCAN\s*=\s*2') "tables/js/grid-viewport.js: column overscan must be 2"
  Assert-True ($tablesViewport -match 'function ensureCellVisible\(') "tables/js/grid-viewport.js: must expose ensureCellVisible"
}

$tablesWorkbookPath = Join-Path $Root 'tables/js/workbook.js'
if (Test-Path $tablesWorkbookPath) {
  $tablesWorkbook = Get-Content -Raw -Encoding UTF8 $tablesWorkbookPath
  Assert-True ($tablesWorkbook -match '\^\[=\+\\-@\\t\\r\]') "tables/js/workbook.js: CSV text values must be protected from formula injection"
  foreach ($fixture in @('=CMD', '+SUM', '-1+1', '@IMPORT')) {
    Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/tables-storage-viewport-behavior.html')) -match [regex]::Escape($fixture)) "Tables CSV behavior test must cover $fixture"
  }
  Assert-True ($slidesModalUi -match 'bodyNode\s*=\s*null') "slides/js/modal-ui.js: showModal must accept bodyNode"
  Assert-True ($slidesModalUi -notmatch '\binnerHTML\b') "slides/js/modal-ui.js: modal content must not use innerHTML"
  Assert-True ($slidesModalUi -notmatch '\bbody\s*=\s*[''"]') "slides/js/modal-ui.js: modal API must not accept HTML body strings"
}

$slidesAppPath = Join-Path $Root 'slides/js/app.js'
$slidesChartControllerPath = Join-Path $Root 'slides/js/chart-controller.js'
$slidesTableControllerPath = Join-Path $Root 'slides/js/table-controller.js'
foreach ($safeModalFile in @($slidesAppPath, $slidesChartControllerPath, $slidesTableControllerPath)) {
  if (-not (Test-Path $safeModalFile)) { continue }
  $safeModalSource = Get-Content -Raw -Encoding UTF8 $safeModalFile
  Assert-True ($safeModalSource -notmatch '(?m)^\s*body\s*:') "$([IO.Path]::GetFileName($safeModalFile)): modal callers must pass bodyNode, not HTML strings"
}
if (Test-Path $slidesAppPath) {
  $slidesAppSource = Get-Content -Raw -Encoding UTF8 $slidesAppPath
  Assert-True ($slidesAppSource -notmatch '\bfetch\s*\(') "slides/js/app.js: arbitrary network image loading must remain disabled"
  Assert-True ($slidesAppSource -notmatch 'imageUrlField') "slides/js/app.js: image modal must not expose an external URL field"
}

$tablesFormulaParserPath = Join-Path $Root 'tables/js/formula-parser.js'
if (Test-Path $tablesFormulaParserPath) {
  $tablesFormulaParser = Get-Content -Raw -Encoding UTF8 $tablesFormulaParserPath
  Assert-True ($tablesFormulaParser -match 'window\.TablesFormulaParser\s*=') "tables/js/formula-parser.js: should expose a stable TablesFormulaParser namespace"
  foreach ($formulaParserFunction in @('tokenizeFormula', 'parseFormula')) {
    Assert-True ($tablesFormulaParser -match "function $formulaParserFunction\(") "tables/js/formula-parser.js: should own $formulaParserFunction"
  }
}

$tablesFormulaReferencesPath = Join-Path $Root 'tables/js/formula-references.js'
if (Test-Path $tablesFormulaReferencesPath) {
  $tablesFormulaReferences = Get-Content -Raw -Encoding UTF8 $tablesFormulaReferencesPath
  Assert-True ($tablesFormulaReferences -match 'window\.TablesFormulaReferences\s*=') "tables/js/formula-references.js: should expose a stable TablesFormulaReferences namespace"
  foreach ($formulaReferenceFunction in @('getCellValueByIndex', 'rangeToValues')) {
    Assert-True ($tablesFormulaReferences -match "function $formulaReferenceFunction\(") "tables/js/formula-references.js: should own $formulaReferenceFunction"
  }
}

$tablesFormulaFunctionsPath = Join-Path $Root 'tables/js/formula-functions.js'
if (Test-Path $tablesFormulaFunctionsPath) {
  $tablesFormulaFunctions = Get-Content -Raw -Encoding UTF8 $tablesFormulaFunctionsPath
  Assert-True ($tablesFormulaFunctions -match 'window\.TablesFormulaFunctions\s*=') "tables/js/formula-functions.js: should expose a stable TablesFormulaFunctions namespace"
  Assert-True ($tablesFormulaFunctions -match 'const FORMULA_FUNCTIONS\s*=') "tables/js/formula-functions.js: should own the FORMULA_FUNCTIONS registry"
  foreach ($formulaFunction in @('SUM', 'AVERAGE', 'COUNT', 'IF', 'ROUND', 'MOD', 'COUNTIF', 'SUMIF', 'AVERAGEIF', 'TODAY', 'NOW', 'DATE')) {
    Assert-True ($tablesFormulaFunctions -match "(?m)^\s*$formulaFunction\s*:") "tables/js/formula-functions.js: registry should define $formulaFunction"
  }
}

$tablesFormulaEnginePath = Join-Path $Root 'tables/js/formula-engine.js'
if (Test-Path $tablesFormulaEnginePath) {
  $tablesFormulaEngine = Get-Content -Raw -Encoding UTF8 $tablesFormulaEnginePath
  Assert-True ($tablesFormulaEngine -match 'window\.TablesFormulaEngine\s*=') "tables/js/formula-engine.js: should expose a stable TablesFormulaEngine namespace"
  Assert-True ($tablesFormulaEngine -match 'function evaluateFormula\(') "tables/js/formula-engine.js: should own evaluateFormula"
}

$tablesCorePath = Join-Path $Root 'tables/js/core.js'
if (Test-Path $tablesCorePath) {
  $tablesCore = Get-Content -Raw -Encoding UTF8 $tablesCorePath
  Assert-True ($tablesCore -match 'window\.TablesCore\s*=') "tables/js/core.js: should expose the split core facade"
  $tablesAppSource = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tables/js/app.js')
  Assert-True ($tablesAppSource -match 'async function initTablesEditor\(\)[\s\S]*await loadStateFromStorage\(\)') "tables/js/app.js: async boot should await persisted state before rendering"
}

$tablesColumnSizingPath = Join-Path $Root 'tables/js/column-sizing.js'
if (Test-Path $tablesColumnSizingPath) {
  $tablesColumnSizing = Get-Content -Raw -Encoding UTF8 $tablesColumnSizingPath
  Assert-True ($tablesColumnSizing -match 'window\.TablesColumnSizing\s*=') "tables/js/column-sizing.js: should expose a stable TablesColumnSizing namespace"
  foreach ($columnSizingFunction in @('applyColWidths', 'resizeColumn', 'startResize')) {
    Assert-True ($tablesColumnSizing -match "function $columnSizingFunction\(") "tables/js/column-sizing.js: should own $columnSizingFunction"
  }
}

$tablesFormulaBarPath = Join-Path $Root 'tables/js/formula-bar.js'
if (Test-Path $tablesFormulaBarPath) {
  $tablesFormulaBar = Get-Content -Raw -Encoding UTF8 $tablesFormulaBarPath
  Assert-True ($tablesFormulaBar -match 'window\.TablesFormulaBar\s*=') "tables/js/formula-bar.js: should expose a stable TablesFormulaBar namespace"
  Assert-True ($tablesFormulaBar -match 'function insertChar\(') "tables/js/formula-bar.js: should own insertChar"
}

$tablesClipboardPath = Join-Path $Root 'tables/js/clipboard.js'
if (Test-Path $tablesClipboardPath) {
  $tablesClipboard = Get-Content -Raw -Encoding UTF8 $tablesClipboardPath
  Assert-True ($tablesClipboard -match 'window\.TablesClipboard\s*=') "tables/js/clipboard.js: should expose a stable TablesClipboard namespace"
  foreach ($clipboardFunction in @('applyTsvToGridData', 'copySelectionToClipboard', 'pasteToGrid', 'serializeSelectionToTsv')) {
    Assert-True ($tablesClipboard -match "function $clipboardFunction\(") "tables/js/clipboard.js: should own $clipboardFunction"
  }
}

$tablesSelectionActionsPath = Join-Path $Root 'tables/js/selection-actions.js'
if (Test-Path $tablesSelectionActionsPath) {
  $tablesSelectionActions = Get-Content -Raw -Encoding UTF8 $tablesSelectionActionsPath
  Assert-True ($tablesSelectionActions -match 'window\.TablesSelectionActions\s*=') "tables/js/selection-actions.js: should expose a stable TablesSelectionActions namespace"
  foreach ($selectionActionFunction in @('applyFunc', 'deleteSelection')) {
    Assert-True ($tablesSelectionActions -match "function $selectionActionFunction\(") "tables/js/selection-actions.js: should own $selectionActionFunction"
  }
}

$tablesFormattingPath = Join-Path $Root 'tables/js/formatting.js'
if (Test-Path $tablesFormattingPath) {
  $tablesFormatting = Get-Content -Raw -Encoding UTF8 $tablesFormattingPath
  Assert-True ($tablesFormatting -match 'window\.TablesFormatting\s*=') "tables/js/formatting.js: should expose a stable TablesFormatting namespace"
  foreach ($formattingFunction in @('applyStyleToSelection', 'autoFitColumns', 'cycleColor', 'toggleStyle')) {
    Assert-True ($tablesFormatting -match "function $formattingFunction\(") "tables/js/formatting.js: should own $formattingFunction"
  }
}

$tablesStructurePath = Join-Path $Root 'tables/js/structure.js'
if (Test-Path $tablesStructurePath) {
  $tablesStructure = Get-Content -Raw -Encoding UTF8 $tablesStructurePath
  Assert-True ($tablesStructure -match 'window\.TablesStructure\s*=') "tables/js/structure.js: should expose a stable TablesStructure namespace"
  foreach ($structureFunction in @('insertRow', 'deleteRow', 'insertColumn', 'deleteColumn', 'updateInsertHover')) {
    Assert-True ($tablesStructure -match "function $structureFunction\(") "tables/js/structure.js: should own $structureFunction"
  }
}

$tablesChartPath = Join-Path $Root 'tables/js/charts.js'
if (Test-Path $tablesChartPath) {
  $tablesCharts = Get-Content -Raw -Encoding UTF8 $tablesChartPath
  Assert-True ($tablesCharts -match 'window\.TablesCharts\s*=') "tables/js/charts.js: should expose a stable TablesCharts namespace"
  Assert-True ($tablesCharts -match 'function makeChart\(') "tables/js/charts.js: should own chart creation from selected ranges"
  Assert-True ($tablesCharts -match 'function setChartType\(') "tables/js/charts.js: should own chart type switching"
}

$tablesSortingPath = Join-Path $Root 'tables/js/sorting.js'
if (Test-Path $tablesSortingPath) {
  $tablesSorting = Get-Content -Raw -Encoding UTF8 $tablesSortingPath
  Assert-True ($tablesSorting -match 'window\.TablesSorting\s*=') "tables/js/sorting.js: should expose a stable TablesSorting namespace"
  foreach ($sortingFunction in @('compareSortValues', 'sortSelection')) {
    Assert-True ($tablesSorting -match "function $sortingFunction\(") "tables/js/sorting.js: should own $sortingFunction"
  }
}

$tablesWorkbookFilePath = Join-Path $Root 'tables/js/workbook-file.js'
if (Test-Path $tablesWorkbookFilePath) {
  $tablesWorkbookFile = Get-Content -Raw -Encoding UTF8 $tablesWorkbookFilePath
  Assert-True ($tablesWorkbookFile -match 'window\.TablesWorkbookFile\s*=') "tables/js/workbook-file.js: should expose a stable TablesWorkbookFile namespace"
  foreach ($workbookFileFunction in @('exportWorkbook', 'importWorkbookText', 'triggerWorkbookImport')) {
    Assert-True ($tablesWorkbookFile -match "function $workbookFileFunction\(") "tables/js/workbook-file.js: should own $workbookFileFunction"
  }
}

$tablesViewOptionsPath = Join-Path $Root 'tables/js/view-options.js'
if (Test-Path $tablesViewOptionsPath) {
  $tablesViewOptions = Get-Content -Raw -Encoding UTF8 $tablesViewOptionsPath
  Assert-True ($tablesViewOptions -match 'window\.TablesViewOptions\s*=') "tables/js/view-options.js: should expose a stable TablesViewOptions namespace"
  foreach ($viewOptionsFunction in @('changeTheme', 'setZoom')) {
    Assert-True ($tablesViewOptions -match "function $viewOptionsFunction\(") "tables/js/view-options.js: should own $viewOptionsFunction"
  }
}

$tablesCellFormatUiPath = Join-Path $Root 'tables/js/cell-format-ui.js'
if (Test-Path $tablesCellFormatUiPath) {
  $tablesCellFormatUi = Get-Content -Raw -Encoding UTF8 $tablesCellFormatUiPath
  Assert-True ($tablesCellFormatUi -match 'window\.TablesCellFormatUi\s*=') "tables/js/cell-format-ui.js: should expose a stable TablesCellFormatUi namespace"
  foreach ($cellFormatUiFunction in @('applyNumberFormat', 'formatDisplayValue', 'getSelectionStats', 'updateSelectionStats', 'updateToolbarState')) {
    Assert-True ($tablesCellFormatUi -match "function $cellFormatUiFunction\(") "tables/js/cell-format-ui.js: should own $cellFormatUiFunction"
  }
}

$tablesCalculationPath = Join-Path $Root 'tables/js/calculation.js'
if (Test-Path $tablesCalculationPath) {
  $tablesCalculation = Get-Content -Raw -Encoding UTF8 $tablesCalculationPath
  Assert-True ($tablesCalculation -match 'window\.TablesCalculation\s*=') "tables/js/calculation.js: should expose a stable TablesCalculation namespace"
  Assert-True ($tablesCalculation -match 'function recalculateAll\(') "tables/js/calculation.js: should own recalculateAll"
}

$tablesAppPath = Join-Path $Root 'tables/js/app.js'
if (Test-Path $tablesAppPath) {
  $tablesApp = Get-Content -Raw -Encoding UTF8 $tablesAppPath
  Assert-True ($tablesApp -match 'window\.TablesApp\s*=\s*window\.TablesApp\s*\|\|\s*\{\}') "tables/js/app.js: should expose a stable TablesApp facade"
  Assert-True ($tablesApp -match 'window\.TablesApp\.boot\s*=') "tables/js/app.js: should expose TablesApp.boot as the stable boot function"
  Assert-True ($tablesApp -match 'window\.initTablesApp\s*=\s*initTablesEditor') "tables/js/app.js: should keep initTablesApp as a compatibility alias"
  Assert-True ($tablesApp -match 'Office(?:UI|Shell)\?*\.registerCommands\?*\.') "tables/js/app.js: should register standard shell commands"
}

$tablesRuntimePath = Join-Path $Root 'tables/js/runtime.js'
if (Test-Path $tablesRuntimePath) {
  $tablesRuntime = Get-Content -Raw -Encoding UTF8 $tablesRuntimePath
  Assert-True ($tablesRuntime -match 'window\.TablesApp\?\.boot\?\.') "tables/js/runtime.js: runtime should boot through the TablesApp facade"
}

$slidesAppPath = Join-Path $Root 'slides/js/app.js'
if (Test-Path $slidesAppPath) {
  $slidesApp = Get-Content -Raw -Encoding UTF8 $slidesAppPath
  Assert-True ($slidesApp -match 'window\.SlidesApp\s*=\s*window\.SlidesApp\s*\|\|\s*\{\}') "slides/js/app.js: should expose a stable SlidesApp facade"
  Assert-True ($slidesApp -match 'window\.SlidesApp\.boot\s*=') "slides/js/app.js: should expose SlidesApp.boot as the stable boot function"
  Assert-True ($slidesApp -notmatch 'DOMContentLoaded') "slides/js/app.js: app module should not self-boot after runtime split"
  Assert-True ($slidesApp -match 'function\s+renderAll\(\)\s*\{[\s\S]*?renderFileName\(\);[\s\S]*?renderColorPalette\(\);[\s\S]*?renderWorkspace\(\);[\s\S]*?\}') "slides/js/app.js: full render should delegate workspace rendering after filename and palette"
  Assert-True ($slidesApp -match 'function\s+renderWorkspace\(\)\s*\{[\s\S]*?renderStage\(\);[\s\S]*?renderSlideList\(\);[\s\S]*?renderToolbarState\(\);[\s\S]*?renderStatus\(\);[\s\S]*?\}') "slides/js/app.js: workspace render should keep stage, thumbnails, toolbar, and status together"
  Assert-True ($slidesApp -match 'function\s+renderCurrentSlideWorkspace\(\)\s*\{[\s\S]*?renderStage\(\);[\s\S]*?renderCurrentSlideThumbnail\(\);[\s\S]*?renderToolbarState\(\);[\s\S]*?renderStatus\(\);[\s\S]*?\}') "slides/js/app.js: current-slide changes should update only the active thumbnail"
  Assert-True ($slidesApp -match "import\s+\{\s*createTableController\s*\}\s+from\s+['""]\.\/table-controller\.js['""]") "slides/js/app.js: should delegate table orchestration to table-controller.js"
  Assert-True ($slidesApp -notmatch "from\s+['""]\.\/table-element\.js['""]") "slides/js/app.js: should not import table domain operations directly"
  Assert-True ($slidesApp -match "import\s+\{\s*createChartController\s*\}\s+from\s+['""]\.\/chart-controller\.js['""]") "slides/js/app.js: should delegate chart orchestration to chart-controller.js"
  Assert-True ($slidesApp -notmatch "from\s+['""]\.\/chart-element\.js['""]") "slides/js/app.js: should not import chart domain operations directly"
}

$slidesRuntimePath = Join-Path $Root 'slides/js/runtime.js'
if (Test-Path $slidesRuntimePath) {
  $slidesRuntime = Get-Content -Raw -Encoding UTF8 $slidesRuntimePath
  Assert-True ($slidesRuntime -match 'window\.SlidesApp\?\.boot\?\.') "slides/js/runtime.js: runtime should boot through the SlidesApp facade"
}

$textIndexPath = Join-Path $Root 'text/index.html'
if (Test-Path $textIndexPath) {
  $textHtml = Get-Content -Raw -Encoding UTF8 $textIndexPath
  Assert-True ($textHtml -match 'src="js/app\.js"') "text/index.html: should load js/app.js as the local boot layer"
  Assert-True ($textHtml -match 'src="js/runtime\.js"') "text/index.html: should load js/runtime.js as the runtime entrypoint"
  Assert-True ($textHtml -notmatch 'src="app\.js"') "text/index.html: should not load the legacy root app.js path after js/ migration"
  Assert-True ($textHtml -match 'src="\.\./office-storage\.js"[\s\S]*src="core/storage\.js"[\s\S]*src="js/app\.js"') "text/index.html: shared and Text storage modules must load before app boot"
}

$textStoragePath = Join-Path $Root 'text/core/storage.js'
if (Test-Path $textStoragePath) {
  $textStorage = Get-Content -Raw -Encoding UTF8 $textStoragePath
  Assert-True ($textStorage -match "createDraftStore\(\{[\s\S]*app:\s*'text'[\s\S]*key:\s*'text'") "text/core/storage.js: must use the shared Text draft store"
  Assert-True ($textStorage -match 'MAX_DRAFT_BYTES\s*=\s*8\s*\*\s*1024\s*\*\s*1024') "text/core/storage.js: draft size must be capped at 8 MiB"
  Assert-True ($textStorage -match 'AUTOSAVE_DELAY_MS\s*=\s*300') "text/core/storage.js: autosave debounce must be 300 ms"
  Assert-True ($textStorage -match "visibilitychange" -and $textStorage -match "pagehide") "text/core/storage.js: must flush on visibilitychange and pagehide"
  Assert-True ($textStorage -match 'bootRevision[\s\S]*getDocumentRevision') "text/core/storage.js: restore must be guarded by a boot revision"
}

$textEditorPath = Join-Path $Root 'text/ui/editor.js'
if (Test-Path $textEditorPath) {
  $textEditor = Get-Content -Raw -Encoding UTF8 $textEditorPath
  foreach ($method in @('getDraftPayload', 'restoreDraft', 'clearDocument')) {
    Assert-True ($textEditor -match "function $method\(") "text/ui/editor.js: expected public $method method"
  }
  foreach ($limit in @('MAX_TEXT_FILE_BYTES', 'MAX_DOCX_FILE_BYTES', 'MAX_IMAGE_FILE_BYTES', 'MAX_IMAGE_PIXELS')) {
    Assert-True ($textEditor -match "const $limit\s*=") "text/ui/editor.js: missing $limit import limit"
  }
  Assert-True ($textEditor -match 'createImageBitmap' -and $textEditor -match 'URL\.revokeObjectURL') "text/ui/editor.js: image dimensions must be decoded safely and object URLs revoked"
}

$textFindPath = Join-Path $Root 'text/ui/find.js'
Assert-True (Test-Path $textFindPath) 'text/ui/find.js: search and replace module must exist'
if (Test-Path $textFindPath) {
  $textFind = Get-Content -Raw -Encoding UTF8 $textFindPath
  # Пошук не змінює документ: підсвітка через CSS Custom Highlight API, а не <mark> у DOM.
  Assert-True ($textFind -match 'CSS\.highlights') 'text/ui/find.js: match highlights must not mutate the document DOM'
  Assert-True ($textFind -notmatch 'surroundContents|search-hit|innerHTML') 'text/ui/find.js: must not wrap matches or write HTML'
  Assert-True ($textFind -match 'tr\[data-art-table-repeat\]') 'text/ui/find.js: repeated table headers must be excluded from search'
}

$textIndexPath = Join-Path $Root 'text/index.html'
if (Test-Path $textIndexPath) {
  $textIndex = Get-Content -Raw -Encoding UTF8 $textIndexPath
  # Перемикач правопису має реальний checked-стан, а пояснення не обіцяє офлайн-словник.
  Assert-True ($textIndex -match '<button[^>]*data-action="toggle-spellcheck"[^>]*role="menuitemcheckbox"[^>]*aria-checked="(true|false)"') 'text/index.html: spellcheck toggle must be a menuitemcheckbox with aria-checked'
  Assert-True ($textIndex -match 'id="spellcheckHelp"') 'text/index.html: help must explain where the spellcheck dictionary comes from'
}

$textStylePath = Join-Path $Root 'text/style.css'
$textDocxPath = Join-Path $Root 'text/formats/docx.js'
$docxImport = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'text/formats/docx-import.js')
if ((Test-Path $textStylePath) -and (Test-Path $textDocxPath)) {
  $textStyle = Get-Content -Raw -Encoding UTF8 $textStylePath
  $textDocx = Get-Content -Raw -Encoding UTF8 $textDocxPath
  # C2(а): розрив сторінки не додає зайвої сторінки в друку й переноситься в DOCX.
  Assert-True ($textStyle -match '@media print[\s\S]*hr\[style\*="break-after"\][\s\S]*?break-after:\s*auto\s*!important') 'text/style.css: print must neutralize the inline break of a page break'
  Assert-True ($textDocx -match 'new PageBreak\(\)' -and $docxImport -match 'break-after: ?page') 'text/formats: page breaks must be exported and imported'
  # C2(б): колонтитули не є абзацами: на екрані — окремий шар аркуша, у друку — поля @page, у DOCX — Header/Footer.
  Assert-True ($textStyle -match '@media print[\s\S]*\.page-chrome\s*\{\s*display:\s*none') 'text/style.css: print must hide the screen header/footer layer'
  Assert-True ($textDocx -match 'PageNumber\.CURRENT' -and $docxImport -match '\$\{kind\}Reference') 'text/formats: header/footer must be exported and imported'
  $textPagePath = Join-Path $Root 'text/ui/page.js'
  if (Test-Path $textPagePath) {
    $textPage = Get-Content -Raw -Encoding UTF8 $textPagePath
    Assert-True ($textPage -match '@top-center' -and $textPage -match 'counter\(page\)') 'text/ui/page.js: header, footer and page numbers must print in page margin boxes'
  }
  # C2(в): зміст — абзаци з позначкою, що проходить санітайзер; у DOCX — крапкова табуляція й попередження.
  $textSanitizePath = Join-Path $Root 'text/core/sanitize.js'
  if (Test-Path $textSanitizePath) {
    $textSanitize = Get-Content -Raw -Encoding UTF8 $textSanitizePath
    Assert-True ($textSanitize -match "'data-art-toc'") 'text/core/sanitize.js: the table of contents marker must survive sanitizing'
  }
  Assert-True ($textDocx -match 'LeaderType\.DOT' -and $textDocx -match "querySelector\('\[data-art-toc\]'\)") 'text/formats/docx.js: table of contents must export with dot leaders and warn before saving'
  Assert-True ($textStyle -match '@media print[\s\S]*data-art-toc-stale\]::after\s*\{\s*content:\s*none') 'text/style.css: the stale table of contents marker must not print'
  # C2(г): розділ — розрив сторінки з data-art-section; друк через іменовані сторінки, DOCX — розділи Word.
  if (Test-Path $textSanitizePath) {
    Assert-True ($textSanitize -match "'data-art-section'") 'text/core/sanitize.js: section settings must survive sanitizing'
  }
  Assert-True ($textDocx -match "hasAttribute\('data-art-section'\)" -and $docxImport -match 'sectPr') 'text/formats: section breaks must export as Word sections and be imported'
  if (Test-Path $textPagePath) {
    Assert-True ($textPage -match 'function setSectionPrintPages' -and $textPage -match 'function normalizeSettings') 'text/ui/page.js: sections must print as named pages with validated settings'
  }
  # C2(ґ): колонки заповнюються по черзі й переносяться в DOCX як колонки розділу Word.
  Assert-True ($textStyle -match '\.page-content\s*\{\s*column-gap:\s*1\.25cm;\s*column-fill:\s*auto;') 'text/style.css: columns must fill in order on screen and in print'
  Assert-True ($textStyle -match '@media print[\s\S]*?\.page\s*\{\s*width:\s*100%;') 'text/style.css: printed pages must use the full print width so columns stay on paper'
  Assert-True ($textStyle -match '@media print[\s\S]*?\.pages-wrap\s*\{[^}]*min-width:\s*0\s*!important') 'text/style.css: print must not size the page stack to the unbounded max-content of columns'
  Assert-True ($textStyle -match '@media print[\s\S]*?\.pages-wrap\s*\{[^}]*justify-content:\s*flex-start') 'text/style.css: print must start the page stack at the left edge so wider section pages stay on paper'
  Assert-True ($textStyle -match '@media print[\s\S]*?body,\s*html\s*\{[^}]*background:\s*#fff\s*!important') 'text/style.css: print must paint html and body white so the shell background does not show under the last page'
  Assert-True ($textStyle -match '@media print[\s\S]*?\.page-content\s*\{\s*height:\s*auto;\s*column-fill:\s*balance;') 'text/style.css: printed columns must balance so one page stays on one sheet'
  if (Test-Path $textPagePath) {
    Assert-True ($textPage -match 'function _printTextWidth') 'text/ui/page.js: printed pages must get an exact text width in centimetres'
    Assert-True ($textPage -match 'Math\.min\(\.\.\.widths\)' -and $textPage -match '\.pages-wrap, #editor\.document-editor \{ width:') 'text/ui/page.js: with sections every printed page and the page stack must use the narrowest section text width, or Chrome scales the whole print down'
  }
  Assert-True ($textDocx -match 'column:\s*\{\s*count:\s*columns' -and $docxImport -match "'cols'") 'text/formats: columns must export as Word section columns and be imported'
}

# 1.2: власне читання DOCX — з межами, без DTD і зовнішніх ресурсів, результат через санітайзер.
$docxImport = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'text/formats/docx-import.js')
foreach ($limit in @('MAX_ENTRIES', 'MAX_TOTAL_BYTES', 'MAX_XML_BYTES', 'MAX_COMPRESSION_RATIO', 'MAX_XML_NODES', 'MAX_DEPTH')) {
  Assert-True ($docxImport -match "$limit\s*:") "text/formats/docx-import.js: missing $limit limit"
}
Assert-True ($docxImport -match 'DOCTYPE\|ENTITY') 'text/formats/docx-import.js: DTD and entities must be rejected'
Assert-True ($docxImport -notmatch 'fetch\(|XMLHttpRequest') 'text/formats/docx-import.js: the importer must not load external resources'
Assert-True ($textDocx -match 'ArtSanitize\.clean\(own\.html\)' -and $textDocx -notmatch 'mammoth') 'text/formats/docx.js: imported DOCX must be sanitized and have no second reader'

$textHistoryPath = Join-Path $Root 'text/core/history.js'
if (Test-Path $textHistoryPath) {
  $textHistory = Get-Content -Raw -Encoding UTF8 $textHistoryPath
  Assert-True ($textHistory -match 'MAX_HISTORY_ENTRIES\s*=\s*80') "text/core/history.js: history entry limit must be 80"
  Assert-True ($textHistory -match 'MAX_HISTORY_BYTES\s*=\s*24\s*\*\s*1024\s*\*\s*1024') "text/core/history.js: history byte limit must be 24 MiB"
  # C1: історія зберігає логічний потік, а не сторінковий DOM.
  Assert-True ($textHistory -match 'ArtDocumentModel\.serialize\(') "text/core/history.js: snapshots must use the logical document serializer"
  Assert-True ($textHistory -notmatch 'html:\s*_editor\.innerHTML') "text/core/history.js: snapshots must not store the paginated editor DOM"
  Assert-True (Test-Path (Join-Path $Root 'text/core/document-model.js')) "text/core/document-model.js: logical document model must exist"
}

$textDocxPath = Join-Path $Root 'text/formats/docx.js'
if (Test-Path $textDocxPath) {
  $textDocx = Get-Content -Raw -Encoding UTF8 $textDocxPath
  foreach ($limit in @('MAX_IMPORTED_DOM_NODES', 'MAX_IMPORTED_TEXT_CHARS', 'MAX_IMPORTED_IMAGES')) {
    Assert-True ($textDocx -match "const $limit\s*=") "text/formats/docx.js: missing post-conversion $limit limit"
  }
  Assert-True ($textDocx -match '_validateConvertedHtml\(html\)') "text/formats/docx.js: converted HTML must be validated before import"
}

$textAppPath = Join-Path $Root 'text/js/app.js'
if (Test-Path $textAppPath) {
  $textApp = Get-Content -Raw -Encoding UTF8 $textAppPath
  Assert-True ($textApp -match 'window\.TextApp\s*=') "text/js/app.js: should expose TextApp facade"
  Assert-True ($textApp -match 'Office(?:UI|Shell)\?*\.registerCommands\?*\.') "text/js/app.js: should register standard shell commands"
}

$textRuntimePath = Join-Path $Root 'text/js/runtime.js'
if (Test-Path $textRuntimePath) {
  $textRuntime = Get-Content -Raw -Encoding UTF8 $textRuntimePath
  Assert-True ($textRuntime -match 'window\.TextApp\?\.boot\?\.') "text/js/runtime.js: runtime should boot through TextApp"
}
if (Test-Path $textIndexPath) {
  $textHtml = Get-Content -Raw -Encoding UTF8 $textIndexPath
  $textModalStart = $textHtml.IndexOf('<!-- Зберегти як -->')
  $textModalEnd = $textHtml.IndexOf('<!-- ════════════════════════════════════════', [Math]::Max(0, $textModalStart + 1))
  if ($textModalStart -ge 0 -and $textModalEnd -gt $textModalStart) {
    $textModalHtml = $textHtml.Substring($textModalStart, $textModalEnd - $textModalStart)
    Assert-True ($textModalHtml -notmatch '\son(?:click|keydown)=') "text/index.html: modal inline handlers should stay migrated to data attributes and JS bindings"
  }
}

$officeShellPath = Join-Path $Root 'office-shell.js'
if (Test-Path $officeShellPath) {
  $officeShell = Get-Content -Raw -Encoding UTF8 $officeShellPath
  Assert-True ($officeShell -match 'function runCommand\(') "office-shell.js: expected shared runCommand helper for editor shell adapters"
  Assert-True ($officeShell -match 'function openFilePicker\(') "office-shell.js: expected shared openFilePicker helper for editor shell adapters"
  Assert-True ($officeShell -match 'function registerCommands\(') "office-shell.js: expected shared registerCommands helper for editor shell adapters"
  Assert-True ($officeShell -match 'function bootEditor\(') "office-shell.js: expected shared bootEditor helper for standard editor boot flow"
  foreach ($fileMethod in @('openFile', 'fileOpened', 'saveFile', 'warnUnsaved')) {
    Assert-True ($officeShell -match "function $fileMethod\(") "office-shell.js: expected shared $fileMethod helper"
  }
  # Кожен редактор зберігає в той самий файл, забуває його після заміни документа й попереджає про незбережене.
  foreach ($editorName in @('text', 'tables', 'slides', 'paint', 'vector', 'flowcharts')) {
    $editorSource = (Get-ChildItem -Path (Join-Path $Root $editorName) -Recurse -Filter '*.js' | ForEach-Object { Get-Content -Raw -Encoding UTF8 $_.FullName }) -join "`n"
    foreach ($fileMethod in @('openFile', 'fileOpened', 'saveFile', 'warnUnsaved')) {
      Assert-True ($editorSource -match "OfficeShell\??\.$fileMethod\b") "${editorName}: must use OfficeShell.$fileMethod"
    }
  }
  Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/run-browser-smoke.ps1')) -match 'save-file-behavior\.html') 'tests/run-browser-smoke.ps1: Save file smoke page must run'
  Assert-True ($officeShell -match 'window\.OfficeShell\s*=') "office-shell.js: helper API must be exported on window.OfficeShell"
}

$officeStoragePath = Join-Path $Root 'office-storage.js'
if (Test-Path $officeStoragePath) {
  $officeStorage = Get-Content -Raw -Encoding UTF8 $officeStoragePath
  foreach ($storageFunction in @('createDraftStore', 'clearAllKnownDrafts', 'getDraftStatus')) {
    Assert-True ($officeStorage -match "function $storageFunction\(") "office-storage.js: expected shared $storageFunction API"
    Assert-True ($officeStorage -match "\b$storageFunction[,\s]") "office-storage.js: $storageFunction must be exported on window.OfficeStorage"
  }
  foreach ($draftMethod in @('load', 'save', 'clear', 'flush', 'getStatus')) {
    Assert-True ($officeStorage -match "\b$draftMethod[,\s]") "office-storage.js: draft store must expose $draftMethod"
  }
  Assert-True ($officeStorage -match "CustomEvent\('office:storage-error'") "office-storage.js: storage failures must emit office:storage-error"
  Assert-True ($officeStorage -match 'schemaVersion:\s*SCHEMA_VERSION[\s\S]*savedAt:\s*Date\.now\(\)[\s\S]*revision[\s\S]*payload') "office-storage.js: records must contain schemaVersion, savedAt, revision, and payload"
  Assert-True ($officeStorage -match 'makeRecord\(nextRevision\(\),\s*null\)') "office-storage.js: clear must persist a tombstone"
  # E2, спільний ПК: очищення не скасовується застарілим автозбереженням.
  Assert-True ($officeStorage -match 'writeClearMark\(key, mark\)' -and $officeStorage -match 'readClearMark\(key\) !== knownClearMark') "office-storage.js: a page opened before another tab cleared the draft must not save it back"
  Assert-True ($officeStorage -match 'sessionEnding = true;\s*const cleared = await clearAllKnownDrafts\(\)') "office-storage.js: end session must stop all saves before clearing"
  Assert-True ($officeStorage -match "addEventListener\('pagehide', stopWhenSessionEnds, \{ capture: true \}\)" -and $officeStorage -match "addEventListener\('beforeunload', stopWhenSessionEnds" -and $officeStorage -match "addEventListener\('visibilitychange', stopWhenSessionEnds") "office-storage.js: unload autosaves and leave prompts of editors must not run after ending the session"
  # 1.3: кожен документ має власну чернетку, яку пише лише одна вкладка; чужу показує тільки вибір користувача.
  Assert-True ($officeStorage -match 'sessionStorage\.setItem' -and $officeStorage -match 'navigator\.locks\.request' -and $officeStorage -match 'function showDraftChooser\(') "office-storage.js: drafts must be kept per document, guarded by a tab lock, and opened only by choice"
  Assert-True ($officeStorage -match 'function bindIdleHint\(' -and $officeStorage -match "setAttribute\('role', 'status'\)" -and $officeStorage -notmatch 'bindIdleHint[\s\S]*?showConfirmation[\s\S]*?function bindStorageUi') "office-storage.js: the shared-PC idle hint must be a non-modal status without deletion"
}

$officeUiPath = Join-Path $Root 'office-ui.js'
if (Test-Path $officeUiPath) {
  $officeUi = Get-Content -Raw -Encoding UTF8 $officeUiPath
  Assert-True ($officeUi -match 'function openModal\(') "office-ui.js: expected shared openModal helper for modal state contract"
  Assert-True ($officeUi -match '\bopenModal,') "office-ui.js: openModal must be exported on window.OfficeUI"
  Assert-True ($officeUi -match 'function setPressed\(') "office-ui.js: expected shared setPressed helper for active/aria-pressed state"
  Assert-True ($officeUi -match '\bsetPressed,') "office-ui.js: setPressed must be exported on window.OfficeUI"
  Assert-True ($officeUi -match 'function openFilePicker\(') "office-ui.js: expected shared openFilePicker helper for file input activation"
  Assert-True ($officeUi -match '\bopenFilePicker,') "office-ui.js: openFilePicker must be exported on window.OfficeUI"
  Assert-True ($officeUi -match 'function registerCommand\(') "office-ui.js: expected shared registerCommand helper for editor command adapters"
  Assert-True ($officeUi -match 'function registerCommands\(') "office-ui.js: expected shared registerCommands helper for editor command adapters"
  Assert-True ($officeUi -match 'function runCommand\(') "office-ui.js: expected shared runCommand helper for editor command adapters"
  Assert-True ($officeUi -match '\bregisterCommands,') "office-ui.js: registerCommands must be exported on window.OfficeUI"
  Assert-True ($officeUi -match '\brunCommand,') "office-ui.js: runCommand must be exported on window.OfficeUI"
  Assert-True ($officeUi -match 'function dispatchOverlayClose\(') "office-ui.js: expected overlay close event helper for local state cleanup"
  Assert-True ($officeUi -match '\bdispatchOverlayClose,') "office-ui.js: dispatchOverlayClose must be exported on window.OfficeUI"
  Assert-True ($officeUi -match "CustomEvent\('office:overlayclose'") "office-ui.js: overlay close helper must emit office:overlayclose"
  Assert-True ($officeUi -match 'function setAttributeIfChanged\(') "office-ui.js: observed attributes must be written only when changed to avoid MutationObserver loops"
  Assert-True ($officeUi -match "setAttributeIfChanged\(modal,\s*'aria-hidden',\s*visible \? 'false' : 'true'\)") "office-ui.js: modal sync must not repeatedly set aria-hidden from MutationObserver callbacks"
  Assert-True ($officeUi -match 'getActiveModal\(\)\?\.contains\(event\.target\)') "office-ui.js: global pointerdown close must ignore clicks inside the active modal"
  Assert-True ($officeUi -match '\.menu-dropdown') "office-ui.js: global pointerdown close must ignore interactions inside actual menu dropdowns"
  Assert-True ($officeUi -match '!panel\.classList\.contains\(''modal-box''\)') "office-ui.js: enhanceModal must not add office-modal sizing to existing modal-box panels"
  Assert-True ($officeUi -match '!panel\.contains\(document\.activeElement\)') "office-ui.js: modal focus sync must avoid refocusing when focus is already inside the modal"
}

$swPath = Join-Path $Root 'sw.js'
if (Test-Path $swPath) {
  $sw = Get-Content -Raw -Encoding UTF8 $swPath
  foreach ($assetGroup in @('CORE_SHELL_ASSETS', 'TEXT_ASSETS', 'TABLES_ASSETS', 'SLIDES_ASSETS', 'PAINT_ASSETS', 'VECTOR_ASSETS', 'FLOWCHARTS_ASSETS')) {
    Assert-True ($sw -match "const $assetGroup =") "sw.js: expected named offline group $assetGroup"
  }
  Assert-True ($sw -match 'const CACHE_GROUPS =') "sw.js: named asset groups must map to separate caches"
  Assert-True ($sw -match 'const GROUP_CACHE_NAMES =') "sw.js: each asset group must have a dedicated cache"
  Assert-True ($sw -match 'const RUNTIME_CACHE =') "sw.js: expected a dedicated runtime cache bucket"
  Assert-True ($sw -match 'const OFFLINE_STATUS_CACHE =') "sw.js: failed offline resources must be persisted"
  Assert-True ($sw -match 'Promise\.allSettled') "sw.js: partial cache failures must not abort the complete install pass"
  Assert-True ($sw -match "type === 'CHECK_OFFLINE_STATUS'") "sw.js: missing CHECK_OFFLINE_STATUS message API"
  Assert-True ($sw -match "type === 'RETRY_OFFLINE_CACHE'") "sw.js: missing RETRY_OFFLINE_CACHE message API"
  Assert-True ($sw -match "type: 'OFFLINE_STATUS'") "sw.js: status response must identify its payload"
  Assert-True ($sw -match 'editors\[editor\] = \{ ready:') "sw.js: status response must expose per-editor readiness"
  # E1: неповне оновлення не має забрати в редакторів офлайн-готовність попередньої версії.
  Assert-True ($sw -match 'event\.waitUntil\(installCurrentVersion\(\)') "sw.js: install must go through installCurrentVersion"
  Assert-True ($sw -match 'async function editorsLostByUpdate\(' -and $sw -match 'throw new Error\(`Offline update is incomplete') "sw.js: an update that loses prepared editors must be rejected so the previous version stays active"
  # Запис статусу попередньої версії може загубитися після аварійного завершення браузера.
  Assert-True ($sw -match 'async function previousGroupReady\(' -and $sw -match 'CACHE_GROUPS\[group\]\.every\(asset => cachedUrls\.has\(assetUrl\(asset\)\)\)') "sw.js: previous readiness must also be derived from the previous version's group caches"
  Assert-True ($sw -notmatch 'if \(!failures\) continue;') "sw.js: a missing previous status record must not skip the previous version"
  Assert-True ($sw -match 'const MAX_RUNTIME_ENTRIES =') "sw.js: runtime cache should declare an explicit size cap"
  # 1.4: сторінка й усі її файли — однієї версії; нова версія чекає на закриття редакторів або згоду.
  Assert-True ($sw -match 'if \(group\) event\.respondWith\(versionedAsset\(' -and $sw -match 'groupsReady\(\[''core''') "sw.js: precached pages and assets must be served from the cache of one version"
  Assert-True ($sw -notmatch 'installCurrentVersion\(\)\.then\(\(\) => self\.skipWaiting\(\)\)' -and $sw -match "type === 'ACTIVATE_UPDATE'") "sw.js: a new version must wait for editors to close or for the user"
  $declaredVersion = [regex]::Match($sw, "const CACHE_VERSION = '([^']+)';").Groups[1].Value
  Assert-True ($declaredVersion.EndsWith('-' + (Get-PrecacheDigest -Root $Root))) "sw.js: precached files changed but CACHE_VERSION did not; run tests/update-cache-version.ps1"
  Assert-True ($sw -match 'trimRuntimeCache') "sw.js: runtime cache should be pruned after writes"
  Assert-True ($sw -notmatch 'caches\.match\(request\)\.then\(cached => \{\s*if \(cached\) return cached;\s*return fetch\(request\)') "sw.js: legacy blanket cache-first handler should be removed"
  Assert-ServiceWorkerPrecache $sw
}

$offlinePath = Join-Path $Root 'offline.js'
if (Test-Path $offlinePath) {
  $offline = Get-Content -Raw -Encoding UTF8 $offlinePath
  Assert-True ($offline -match 'navigator\.serviceWorker\.register') "offline.js: service worker registration must remain enabled"
  Assert-True ($offline -match 'console\.error\(`Offline') "offline.js: technical registration/cache errors must be logged"
  Assert-True ($offline -match "CustomEvent\('office:offline-error'") "offline.js: failures must emit office:offline-error"
  Assert-True ($offline -match "'Офлайн недоступний'") "offline.js: incomplete caches need an explicit not-ready label"
  Assert-True ($offline -match "'Працює офлайн'") "offline.js: confirmed offline readiness needs an explicit ready label"
  Assert-True ($offline -match "postToWorker\(currentRegistration, 'CHECK_OFFLINE_STATUS'\)") "offline.js: ready UI must be based on Service Worker status"
  Assert-True ($offline -notmatch '\.catch\(\(\) => \{\s*\}\)') "offline.js: registration errors must not be swallowed silently"
  Assert-True ($offline -notmatch 'getRegistrations\(\)[\s\S]*unregister\(\)') "offline.js: must not unregister the service worker during normal boot"
  Assert-True ($offline -notmatch 'caches\.keys\(\)[\s\S]*caches\.delete') "offline.js: must not clear offline caches during normal boot"
}

$offlineSmokeRunnerPath = Join-Path $Root 'tests/run-offline-smoke.ps1'
if (Test-Path $offlineSmokeRunnerPath) {
  $offlineSmokeRunner = Get-Content -Raw -Encoding UTF8 $offlineSmokeRunnerPath
  Assert-True ($offlineSmokeRunner -match 'TcpListener') "run-offline-smoke.ps1: expected dynamic port allocation"
  Assert-True ($offlineSmokeRunner -match '--user-data-dir=\$profilePath') "run-offline-smoke.ps1: online and offline phases must share one temporary Chrome profile"
  Assert-True ($offlineSmokeRunner -match 'Stop-Process[\s\S]*phase=offline') "run-offline-smoke.ps1: local server must stop before the offline phase"
  Assert-True ($offlineSmokeRunner -match 'StartsWith\(\$resolvedTests') "run-offline-smoke.ps1: profile cleanup must validate its owning tests directory"
  Assert-True ($offlineSmokeRunner -match 'Remove-Item -LiteralPath \$resolvedProfile') "run-offline-smoke.ps1: cleanup must target only the resolved temporary profile"
  Assert-True ($offlineSmokeRunner -match 'phase=partial' -and $offlineSmokeRunner -match 'phase=update') "run-offline-smoke.ps1: partial cache failure and incomplete update phases must run"
  Assert-True ($offlineSmokeRunner -match '-FailPaths' -and $offlineSmokeRunner -match '-CacheVersionOverride') "run-offline-smoke.ps1: failure phases must use the test server switches instead of copying the repository"
}

$offlineSmokePagePath = Join-Path $Root 'tests/offline-smoke.html'
if (Test-Path $offlineSmokePagePath) {
  $offlineSmokePage = Get-Content -Raw -Encoding UTF8 $offlineSmokePagePath
  Assert-True ($offlineSmokePage -match '-offline-status`\)\)\.delete\(') "offline-smoke.html: the update phase must remove the previous status record so the cache-based guard is always exercised"
}

# Browser/offline smoke мають завершуватися контрольовано навіть із завислим Chrome.
$processHelpers = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/test-process-helpers.ps1')
Assert-True ($processHelpers -match 'WaitForExit\(\$TimeoutSeconds \* 1000\)') "test-process-helpers.ps1: browser wait must use a wall-clock timeout"
Assert-True ($processHelpers -match 'Task\]::WaitAll\(\$tasks, \$TimeoutSeconds \* 1000\)') "test-process-helpers.ps1: stdout/stderr reads must be bounded"
Assert-True ($processHelpers -match 'ParentProcessId' -and $processHelpers -match '\$OwnedMarker') "test-process-helpers.ps1: only this run's process tree and profile may be stopped"
Assert-True ($processHelpers -notmatch '(?i)taskkill[^\r\n]*/IM|Get-Process\s+(-Name\s+)?chrome|Name\s*=\s*''chrome\.exe''') "test-process-helpers.ps1: must not stop every chrome.exe"
# E2, спільний ПК: сценарій з IndexedDB у реальному часі йде наживо, без --virtual-time-budget.
$browserRunnerSource = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/run-browser-smoke.ps1')
Assert-True ($browserRunnerSource -match 'function Invoke-LiveSmokePage' -and $browserRunnerSource -match 'Invoke-LiveSmokePage "[^"]*/tests/storage-ui-behavior\.html"') "run-browser-smoke.ps1: shared-PC storage smoke must run live, without virtual time"
# Нестабільні smoke (2026-09-16): чернетки під віртуальним часом обирають сховище гонкою таймерів,
# а service worker посеред завантаження редактора пропускав скрипти сторінки. Контракт раннера:
foreach ($livePage in @('text-storage-behavior', 'tables-named-ranges-behavior', 'slides-behavior')) {
  Assert-True ($browserRunnerSource -match ("Invoke-LiveSmokePage " + '"[^"]*/tests/' + [regex]::Escape($livePage) + '\.html"')) "run-browser-smoke.ps1: $livePage checks drafts in IndexedDB and must run live"
}
Assert-True ($browserRunnerSource -match "'-DisableServiceWorker'") 'run-browser-smoke.ps1: the browser smoke server must run without the service worker'
$serveOfficeSource = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/serve-office.ps1')
Assert-True ($serveOfficeSource -match '\[switch\]\$DisableServiceWorker' -and $serveOfficeSource -match "requestPath -eq 'sw\.js'") 'serve-office.ps1: -DisableServiceWorker must answer sw.js with 404'
Assert-True ($browserRunnerSource -notmatch "virtual-time-budget=35000" -and $browserRunnerSource -match 'VirtualTimeBudgetMs = 90000') 'run-browser-smoke.ps1: the virtual time budget must keep its measured headroom'
Assert-True ($processHelpers -match 'function Invoke-CdpPageEvaluation') "test-process-helpers.ps1: live smoke pages need the shared DevTools evaluation helper"
foreach ($runnerName in @('run-browser-smoke.ps1', 'run-offline-smoke.ps1')) {
  $runner = Get-Content -Raw -Encoding UTF8 (Join-Path $Root "tests/$runnerName")
  Assert-True ($runner -match '\[int\]\$PageTimeoutSeconds = \d+') "${runnerName}: configurable wall-clock page timeout is required"
  Assert-True ($runner -match 'test-process-helpers\.ps1') "${runnerName}: must use bounded process helpers"
  Assert-True ($runner -notmatch '\.WaitForExit\(\)|\.(?:StdoutTask|StderrTask)\.Result') "${runnerName}: unbounded process or output waits are forbidden"
}
$browserSmokeRunner = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/run-browser-smoke.ps1')
Assert-True ($browserSmokeRunner -match 'Wait-CapturedProcess -Capture \$capture -TimeoutSeconds \$PageTimeoutSeconds') "run-browser-smoke.ps1: every Chrome page must run under the wall-clock timeout"
Assert-True ($browserSmokeRunner -notmatch 'Get-ChildItem[^\r\n]*\.browser-profile-\*') "run-browser-smoke.ps1: cleanup must remove only profiles created by this run"

# Головна сторінка не блокує масштабування; контраст і zoom 200% перевіряє browser smoke.
$landingHtml = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'index.html')
$landingViewport = [regex]::Match($landingHtml, '<meta\s+name="viewport"\s+content="([^"]*)"')
Assert-True $landingViewport.Success 'index.html: viewport meta is required'
Assert-True ($landingViewport.Groups[1].Value -notmatch '(?i)user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b') 'index.html: viewport must not block user zoom'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/run-browser-smoke.ps1')) -match 'accessibility-smoke\.html') 'run-browser-smoke.ps1: contrast and zoom smoke must be registered'

# Browser smoke infrastructure: the local server must not block on or drop idle preconnected sockets,
# failed pages must carry the server request log, and accessibility smoke waits for observable conditions.
$serveOfficePath = Join-Path $Root 'tests/serve-office.ps1'
$smokeRunnerPath = Join-Path $Root 'tests/run-browser-smoke.ps1'
$accessibilitySmokePath = Join-Path $Root 'tests/accessibility-smoke.html'
if ((Test-Path $serveOfficePath) -and (Test-Path $smokeRunnerPath) -and (Test-Path $accessibilitySmokePath)) {
  $serveOffice = Get-Content -Raw -Encoding UTF8 $serveOfficePath
  $smokeRunner = Get-Content -Raw -Encoding UTF8 $smokeRunnerPath
  $accessibilitySmoke = Get-Content -Raw -Encoding UTF8 $accessibilitySmokePath
  Assert-True ($serveOffice -match '\[System\.Net\.Sockets\.Socket\]::Select\(') 'tests/serve-office.ps1: should serve connections from a Select loop instead of blocking on idle preconnected sockets'
  Assert-True ($serveOffice -notmatch 'ReadTimeout\s*=') 'tests/serve-office.ps1: must not close connections after a short blocking read timeout'
  Assert-True ($smokeRunner -match 'Assert-ServerKeepsPreconnectedSockets -PortNumber \$Port') 'run-browser-smoke.ps1: should verify that the server keeps preconnected sockets usable'
  Assert-True ($smokeRunner -match "'-LogPath', \`$serverLogPath" -and $smokeRunner -match 'Add-ServerLogDetails') 'run-browser-smoke.ps1: failed pages should include the server log of resources that failed to load'
  Assert-True ($accessibilitySmoke -match 'async function openFileMenu\(doc\) \{[^}]*waitFor\(') 'tests/accessibility-smoke.html: File menu check should wait for visible commands, not a fixed sleep'
  Assert-True ($accessibilitySmoke -notmatch 'await wait\(700\)') 'tests/accessibility-smoke.html: frames should wait for editor readiness, not a fixed 700 ms'
}

# Responsive and text model smoke wait for observable conditions instead of fixed sleeps or timer-only
# polling, which under load either fires before the work is done or burns the virtual time budget.
$responsiveSmokePath = Join-Path $Root 'tests/responsive-smoke.html'
$textModelSmokePath = Join-Path $Root 'tests/text-model-behavior.html'
if ((Test-Path $responsiveSmokePath) -and (Test-Path $textModelSmokePath)) {
  $responsiveSmoke = Get-Content -Raw -Encoding UTF8 $responsiveSmokePath
  $textModelSmoke = Get-Content -Raw -Encoding UTF8 $textModelSmokePath
  Assert-True ($responsiveSmoke -notmatch 'await wait\((?:180|250|350|450)\)') 'tests/responsive-smoke.html: frame and toolbar checks should wait for observable conditions, not fixed sleeps'
  Assert-True ($responsiveSmoke -match "classList\.contains\('office-toolbar-scrollable'\)") 'tests/responsive-smoke.html: overflow gradient check should wait until toolbar scroll classes match its geometry'
  Assert-True ($textModelSmoke -match "addEventListener\('art:paginated'") 'tests/text-model-behavior.html: settle should finish on the art:paginated event, not on timer polling alone'
}

$officeUiPath = Join-Path $Root 'office-ui.js'
if (Test-Path $officeUiPath) {
  $officeUi = Get-Content -Raw -Encoding UTF8 $officeUiPath
  Assert-True ($officeUi -match 'const scheduleToolbarUpdate = callback' -and $officeUi -match 'setTimeout\(run, \d+\)') 'office-ui.js: responsive toolbar scroll state should not depend on requestAnimationFrame alone'
}
Assert-True ($landingHtml -notmatch 'status-badge[^>]*>\s*soon\s*<') 'index.html: editor cards must not show a stale "soon" status'

# XLSX: невідомий результат формули не записується як 0, аркуш без ширин не має порожнього <cols>.
$xlsxAdapter = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tables/js/xlsx-file.js')
Assert-True ($xlsxAdapter -notmatch '</f><v>0</v>') 'tables/js/xlsx-file.js: formulas must not be cached as a made-up zero'
Assert-True ($xlsxAdapter -match 'fullCalcOnLoad="1"') 'tables/js/xlsx-file.js: exported workbooks must ask for recalculation on load'
Assert-True ($xlsxAdapter -notmatch '<cols>\$\{cols\}</cols><sheetData>') 'tables/js/xlsx-file.js: an empty <cols> element makes Excel refuse the file'
Assert-True (Test-Path (Join-Path $Root 'tests/fixtures/compatibility/registry.json')) 'tests/fixtures/compatibility/registry.json: compatibility registry is required'

# Іменовані діапазони: ім'я — вузол AST, який розв'язує рушій; модуль офлайн і під smoke-тестами.
$namedRangesModule = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tables/js/named-ranges.js')
Assert-True ($namedRangesModule -match 'window\.TablesNamedRanges\s*=') 'tables/js/named-ranges.js: should expose TablesNamedRanges'
Assert-True ($namedRangesModule -match 'NAMED_RANGE_MAX_COUNT\s*=\s*100') 'tables/js/named-ranges.js: workbook names must stay limited'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tables/js/formula-parser.js')) -match "return \{ type: 'name', name: t\.value \}") 'tables/js/formula-parser.js: a bare name must become a name node for the engine, not a text substitution'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tables/index.html')) -match 'src="js/formula-engine\.js"[\s\S]*src="js/named-ranges\.js"[\s\S]*src="js/core\.js"') 'tables/index.html: named-ranges.js should load after formula-engine.js and before core.js'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'sw.js')) -match "'\./tables/js/named-ranges\.js'") 'sw.js: named-ranges.js must be cached for offline use'
Assert-True ($xlsxAdapter -match '<definedNames>') 'tables/js/xlsx-file.js: workbook names must be exported as definedNames'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/run-browser-smoke.ps1')) -match 'tables-named-ranges-behavior\.html') 'tests/run-browser-smoke.ps1: named ranges smoke page must run'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/tables-formula-behavior.html')) -match 'src="\.\./tables/js/named-ranges\.js"') 'tests/tables-formula-behavior.html: formula checks must load named-ranges.js'

# Діаграми аркуша: модель у книзі, малювання над сіткою, OOXML-адаптер, офлайн і smoke.
$chartModelModule = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tables/js/chart-model.js')
Assert-True ($chartModelModule -match 'window\.TablesChartModel\s*=') 'tables/js/chart-model.js: should expose TablesChartModel'
Assert-True ($chartModelModule -match 'CHART_MAX_PER_SHEET\s*=\s*20') 'tables/js/chart-model.js: charts per sheet must stay limited'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tables/js/xlsx-charts.js')) -match 'root\.TablesXlsxCharts\s*=') 'tables/js/xlsx-charts.js: should expose TablesXlsxCharts'
$tablesChartsIndex = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tables/index.html')
Assert-True ($tablesChartsIndex -match 'src="js/named-ranges\.js"[\s\S]*src="js/chart-model\.js"[\s\S]*src="js/core\.js"') 'tables/index.html: chart-model.js should load after named-ranges.js and before core.js'
Assert-True ($tablesChartsIndex -match 'src="js/xlsx-charts\.js"[\s\S]*src="js/xlsx-file\.js"') 'tables/index.html: xlsx-charts.js should load before xlsx-file.js'
Assert-True ($tablesChartsIndex -notmatch 'id="chartModal"') 'tables/index.html: charts live on the sheet; the transient chart modal must stay removed'
$swChartsText = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'sw.js')
Assert-True ($swChartsText -match "'\./tables/js/chart-model\.js'" -and $swChartsText -match "'\./tables/js/xlsx-charts\.js'") 'sw.js: chart modules must be cached for offline use'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tables/js/calculation.js')) -match 'renderSheetCharts\(\)') 'tables/js/calculation.js: recalculation must refresh sheet charts'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/run-browser-smoke.ps1')) -match 'tables-charts-behavior\.html') 'tests/run-browser-smoke.ps1: charts smoke page must run'

# Об'єднані клітинки: модель у книзі, виділення через getBounds, рендер вікном, XLSX mergeCells.
$mergeModelModule = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tables/js/merge-model.js')
Assert-True ($mergeModelModule -match 'window\.TablesMergeModel\s*=' -and $mergeModelModule -match 'MERGE_MAX_PER_SHEET\s*=\s*1000') 'tables/js/merge-model.js: should expose TablesMergeModel with a merge limit'
Assert-True ($tablesChartsIndex -match 'src="js/chart-model\.js"[\s\S]*src="js/merge-model\.js"[\s\S]*src="js/core\.js"') 'tables/index.html: merge-model.js should load after chart-model.js and before core.js'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tables/js/state.js')) -match 'expandBoundsToMerges\(bounds, sheetMerges\)') 'tables/js/state.js: selection bounds must cover whole merged cells'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tables/js/grid.js')) -match 'mergeRenderLayout\(sheetMerges, view\)') 'tables/js/grid.js: merged cells must be laid out against the rendered window, not as a plain colspan'
Assert-True ($xlsxAdapter -match '<mergeCells count=') 'tables/js/xlsx-file.js: merged cells must be exported as mergeCells'
Assert-True ($swChartsText -match "'\./tables/js/merge-model\.js'") 'sw.js: merge-model.js must be cached for offline use'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/run-browser-smoke.ps1')) -match 'tables-merge-behavior\.html') 'tests/run-browser-smoke.ps1: merged cells smoke page must run'

# Ctrl/Cmd+S у Схемах зберігає JSON-проєкт; PNG лишається окремим експортом у меню.
$flowchartsShortcuts = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'flowcharts/js/keyboard-shortcuts.js')
Assert-True ($flowchartsShortcuts -notmatch 'openSaveTitlePrompt|exportPng') 'flowcharts/js/keyboard-shortcuts.js: Ctrl+S must save the project, not export PNG'
Assert-True ($flowchartsShortcuts -match "key === 's'[\s\S]{0,120}runOfficeCommand\?\.\('save'\)") 'flowcharts/js/keyboard-shortcuts.js: Ctrl+S must run the shared save command'
Assert-True ((Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'KEYBOARD_SHORTCUTS.md')) -notmatch 'Поточний допустимий виняток') 'KEYBOARD_SHORTCUTS.md: the Ctrl+S exception must stay removed'

$responsiveSmoke = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'tests/responsive-smoke.html')
foreach ($viewport in @('390, height: 844', '768, height: 1024', '1366, height: 768')) {
  Assert-True ($responsiveSmoke -match [regex]::Escape($viewport)) "responsive-smoke.html: missing viewport $viewport"
}

# Точкові властивості .docx: виділення кольором, горизонтальна лінія й підкреслення мають
# лишатися перевіреними — інакше вони тихо повертаються до жовтого кольору й рядка рисок.
$docxAdapter = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'text/formats/docx.js')
Assert-True ($docxAdapter -match 'function _wordHighlight') 'text/formats/docx.js: highlight colours must map to named Word highlights'
Assert-True ($docxAdapter -notmatch "backgroundColor \? 'yellow'") 'text/formats/docx.js: every highlight must not collapse to yellow'
Assert-True ($docxAdapter -match 'HORIZONTAL_RULE_STYLE_ID') 'text/formats/docx.js: horizontal rule must be exported as a bordered paragraph style'
Assert-True ($docxImport -match "'u'") 'text/formats/docx-import.js: underline must survive the .docx import'
Assert-True ($docxImport -match 'HorizontalRule') 'text/formats/docx-import.js: the exported rule style must map back to <hr>'
$docxDetailsSmoke = Join-Path $Root 'tests/text-docx-details-behavior.html'
Assert-True (Test-Path $docxDetailsSmoke) 'tests/text-docx-details-behavior.html: the .docx details smoke page is required'
Assert-True ($browserSmokeRunner -match 'text-docx-details-behavior.html') 'tests/run-browser-smoke.ps1: the .docx details smoke page must run'

# Крок до суворішого style-src: HTML редакторів не має нести атрибутів style. Що саме блокує
# style-src без unsafe-inline і чому послаблення поки лишається — CSP_STYLE_INVENTORY.md.
Assert-True (Test-Path (Join-Path $Root 'CSP_STYLE_INVENTORY.md')) 'CSP_STYLE_INVENTORY.md: the dynamic styling inventory is required before CSP hardening'
Assert-True (Test-Path (Join-Path $Root 'tests/csp-style-probe.html')) 'tests/csp-style-probe.html: the CSP style probe backs the inventory'
foreach ($service in $services) {
  $serviceHtml = Get-Content -Raw -Encoding UTF8 (Join-Path $Root "$($service.Path)/index.html")
  $styleAttributes = [regex]::Matches($serviceHtml, '<[^>]+\sstyle="').Count
  Assert-True ($styleAttributes -eq 0) "$($service.Path)/index.html: inline style attributes must stay out of the editor shell (found $styleAttributes)"
}

# Растрові шари Малюнків: модель, панель і перевірка мають лишатися разом.
$paintCanvasSource = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'paint/js/canvas.js')
Assert-True ($paintCanvasSource -match 'resetToSingleLayer') 'paint/js/canvas.js: the raster layer stack is required'
Assert-True ($paintCanvasSource -match '_transformLayers') 'paint/js/canvas.js: document transforms must run over every layer'
Assert-True ($paintCanvasSource -match 'restoreLayersFromData') 'paint/js/canvas.js: files without layers must still open'
$paintShellHtml = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'paint/index.html')
Assert-True ($paintShellHtml -match 'id="layerList"') 'paint/index.html: the layers panel is required'
Assert-True (Test-Path (Join-Path $Root 'tests/paint-layers-behavior.html')) 'tests/paint-layers-behavior.html: the layers smoke page is required'
Assert-True ($browserSmokeRunner -match 'paint-layers-behavior\.html') 'tests/run-browser-smoke.ps1: the layers smoke page must run'
$officeUiSource = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'office-ui.js')
$shellOverrides = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'shell-overrides.css')
Assert-True ($officeUiSource -match 'bindResponsiveToolbars') 'office-ui.js: Text/Slides responsive toolbar enhancer is required'
Assert-True ($officeUiSource -match "addEventListener\('wheel'") 'office-ui.js: horizontal toolbar wheel scrolling is required'
Assert-True ($officeUiSource -match 'MutationObserver') 'office-ui.js: active toolbar controls must be revealed after state changes'
Assert-True ($shellOverrides -match 'can-scroll-right') 'shell-overrides.css: toolbar overflow gradient contract is required'
foreach ($service in @('paint', 'vector')) {
  $serviceUi = Get-Content -Raw -Encoding UTF8 (Join-Path $Root "$service/js/ui.js")
  $serviceCss = Get-Content -Raw -Encoding UTF8 (Join-Path $Root "$service/style.css")
  Assert-True ($serviceUi -match "matchMedia\('\(max-width: 760px\)'\)") "$service/js/ui.js: mobile properties panel must start collapsed"
  Assert-True ($serviceCss -match '@media \(max-width: 760px\)[\s\S]*?\.properties-panel\s*\{[\s\S]*?position:\s*absolute[\s\S]*?bottom:\s*calc\(var\(--rail-h-mobile\)') "$service/style.css: mobile properties panel must be an overlay anchored to the tool rail"
  Assert-True ($serviceCss -match '@media \(max-width: 760px\)[\s\S]*?grid-template-rows:\s*minmax\(0, 1fr\) var\(--rail-h-mobile\);\s*position:\s*relative') "$service/style.css: mobile tool rail row and drawer must share --rail-h-mobile"
  Assert-True ($serviceCss -match ':root\[data-office-tools="large"\]\s*\{\s*--rail-h-mobile:\s*88px') "$service/style.css: large labeled tools must raise --rail-h-mobile"
  Assert-True ($serviceCss -notmatch '\.properties-panel[\s\S]{0,400}?bottom:\s*calc\(var\(--status-h\)') "$service/style.css: mobile drawer must not be offset from the statusbar height"
  Assert-True ($serviceCss -match '@media \(max-width: 760px\)[\s\S]*?\.tool-rail\s*\{[\s\S]*?flex-direction:\s*row') "$service/style.css: mobile tool rail must be horizontal"
}
$flowchartsCss = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'flowcharts/style.css')
Assert-True ($flowchartsCss -match '@media \(max-width: 760px\)[\s\S]*?grid-template-rows:\s*116px minmax\(0, 1fr\)') 'flowcharts/style.css: mobile canvas must retain the primary workspace row'
Assert-True ($flowchartsCss -match '@media \(max-width: 760px\)[\s\S]*?\.shape-list\s*\{[\s\S]*?flex-direction:\s*row') 'flowcharts/style.css: mobile shape palette must be horizontal'

$modalContractFiles = @(
  'text/ui/modals.js',
  'tables/js/ui.js',
  'paint/js/ui.js',
  'vector/js/ui.js',
  'slides/js/modal-ui.js',
  'flowcharts/js/ui.js'
)

foreach ($modalContractFile in $modalContractFiles) {
  $fullPath = Join-Path $Root $modalContractFile
  if (-not (Test-Path $fullPath)) { continue }
  $content = Get-Content -Raw -Encoding UTF8 $fullPath
  Assert-True ($content -match "classList\.remove\('hidden'\)|classList\.remove\(""hidden""\)") "${modalContractFile}: modal open path must remove hidden because office-ui.js can add it when closing"
  Assert-True ($content -match "classList\.add\('active'\)|classList\.add\(""active""\)") "${modalContractFile}: modal open path must add active so office-ui.js can detect the modal"
  Assert-True ($content -match "classList\.remove\('active'\)|classList\.remove\(""active""\)") "${modalContractFile}: modal close path must remove active"
  Assert-True ($content -match "setAttribute\('aria-hidden',\s*'false'\)|setAttribute\(""aria-hidden"",\s*""false""\)") "${modalContractFile}: modal open path must expose aria-hidden=false"
  Assert-True ($content -match "setAttribute\('aria-hidden',\s*'true'\)|setAttribute\(""aria-hidden"",\s*""true""\)") "${modalContractFile}: modal close path must restore aria-hidden=true"
}

$sharedModalApiFiles = @(
  'text/ui/modals.js',
  'tables/js/ui.js',
  'flowcharts/js/ui.js'
)

foreach ($sharedModalApiFile in $sharedModalApiFiles) {
  $fullPath = Join-Path $Root $sharedModalApiFile
  if (-not (Test-Path $fullPath)) { continue }
  $content = Get-Content -Raw -Encoding UTF8 $fullPath
  Assert-True ($content -match 'OfficeUI\?\.openModal') "${sharedModalApiFile}: simple modal helpers should delegate to OfficeUI.openModal with a local fallback"
  Assert-True ($content -match 'OfficeUI\?\.closeModal') "${sharedModalApiFile}: simple modal helpers should delegate to OfficeUI.closeModal with a local fallback"
}

$menuStateContractFiles = @(
  @{ File = 'text/ui/menu.js'; State = '_openMenu' },
  @{ File = 'paint/js/ui.js'; State = 'openMenuName' },
  # Vector більше не має floating tool-пікерів: інструменти живуть у лівій rail,
  # а підінструмент вибирається інлайн у панелі параметрів (openPickerName прибрано).
  @{ File = 'vector/js/ui.js'; State = 'openMenuName' },
  @{ File = 'flowcharts/js/ui.js'; State = 'openMenuName' }
)

foreach ($contract in $menuStateContractFiles) {
  $fullPath = Join-Path $Root $contract.File
  if (-not (Test-Path $fullPath)) { continue }
  $content = Get-Content -Raw -Encoding UTF8 $fullPath
  $state = [regex]::Escape($contract.State)
  Assert-True ($content -match "addEventListener\('office:overlayclose'[\s\S]*?$state\s*=\s*null") "$($contract.File): local $($contract.State) must listen for office:overlayclose so office-ui.js cannot leave stale overlay state"
}

$pressedStateFiles = @(
  'text/ui/toolbar.js',
  'tables/js/cell-format-ui.js'
)

foreach ($pressedStateFile in $pressedStateFiles) {
  $fullPath = Join-Path $Root $pressedStateFile
  if (-not (Test-Path $fullPath)) { continue }
  $content = Get-Content -Raw -Encoding UTF8 $fullPath
  Assert-True ($content -match "setAttribute\('aria-pressed',\s*String\(") "${pressedStateFile}: active formatting controls must sync aria-pressed"
  Assert-True ($content -match 'OfficeUI\?\.setPressed') "${pressedStateFile}: active formatting controls should delegate to OfficeUI.setPressed with a local fallback"
}

$toolbarPath = Join-Path $Root 'text/ui/toolbar.js'
if (Test-Path $toolbarPath) {
  $toolbar = Get-Content -Raw -Encoding UTF8 $toolbarPath
  Assert-True ($toolbar -notmatch "textNoColor[\s\S]{0,120}applyColor\('inherit'\)") "text/ui/toolbar.js: textNoColor must not also apply color: inherit after clearing color"
  Assert-True ($toolbar -notmatch "highlightNoColor[\s\S]{0,120}applyHighlight\('transparent'\)") "text/ui/toolbar.js: highlightNoColor must not also apply transparent highlight after clearing highlight"
}

# Системні вікна браузера не мають зрозумілих назв дій: лише OfficeStorage.confirmAction або вікна редакторів.
foreach ($script in Get-ChildItem -Path $Root -Filter *.js -File) { Assert-True ((Get-Content -Raw -Encoding UTF8 $script.FullName) -notmatch '(?<![\w.])(window\.)?(alert|prompt)\(|window\.confirm\(') "$($script.Name): use an own dialog instead of alert/prompt/confirm" }
foreach ($service in $services) {
  foreach ($script in Get-ChildItem -Path (Join-Path $Root $service.Path) -Filter *.js -File -Recurse) {
    Assert-True ((Get-Content -Raw -Encoding UTF8 $script.FullName) -notmatch '(?<![\w.])(window\.)?(alert|prompt)\(|window\.confirm\(') "$($service.Path)/$($script.Name): use an own dialog instead of alert/prompt/confirm"
  }
}

# Шапка в кольорі редактора й спокійні токени. Шапку описує лише shell-overrides.css.
$tokens = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'UI_TOKENS.css')
Assert-True ($tokens -match '--office-font-weight-ui:\s*400' -and $tokens -match '--office-font-weight-strong:\s*600') 'UI_TOKENS.css: interface weights must stay 400 / 600'
Assert-True ($tokens -match '--office-radius-sm:\s*3px' -and $tokens -match '--office-radius-md:\s*4px' -and $tokens -match '--office-radius-lg:\s*6px') 'UI_TOKENS.css: radii must stay 3 / 4 / 6 px'
Assert-True ($tokens -match '\.office-header\s*\{[^}]*background:\s*var\(--office-color-bg-header\)' -and $tokens -match '--office-color-bg-header:\s*color-mix\(in srgb, var\(--office-accent\)') 'UI_TOKENS.css: header must be filled with the service accent'
Assert-True ($tokens -notmatch 'Nunito') 'UI_TOKENS.css: Nunito is not shipped, use the system font stack'
foreach ($service in $services) {
  $serviceName = $service.Path
  $css = Get-Content -Raw -Encoding UTF8 (Join-Path $Root "$serviceName/style.css")
  Assert-True ($css -notmatch '(?m)^\.app-header\s*\{') "$serviceName/style.css: header styles belong to shell-overrides.css"
  $page = Get-Content -Raw -Encoding UTF8 (Join-Path $Root "$serviceName/index.html")
  Assert-True ($page -match 'data-office-save-state' -and $page -match 'data-office-zoom ') "$serviceName/index.html: save state and zoom slider are required"
}

# Пакет В: один набір іконок (Lucide), кожна кнопка панелі має підказку, а базові команди — ще й клавіші.
$iconCss = Join-Path $Root 'vendor/lucide/icons.css'
$iconNames = @{}
if (Test-Path $iconCss) {
  [regex]::Matches((Get-Content -Raw -Encoding UTF8 $iconCss), '(?m)^\.oi-([a-z0-9-]+)\{') | ForEach-Object { $iconNames[$_.Groups[1].Value] = $true }
}
Assert-True ($iconNames.Count -gt 0) 'vendor/lucide/icons.css: icon set is missing'
$usedIcons = @{}
$iconFiles = @(Get-ChildItem -Path $Root -File | Where-Object { $_.Extension -in '.html', '.js', '.css' })
foreach ($service in $services) { $iconFiles += Get-ChildItem -Path (Join-Path $Root $service.Path) -Recurse -File | Where-Object { $_.Extension -in '.html', '.js', '.css' } }
foreach ($file in $iconFiles) {
  $source = Get-Content -Raw -Encoding UTF8 $file.FullName
  Assert-True ($source -notmatch 'fontawesome|\bfa[srb]?[ -](solid|regular|fa-)') "$($file.Name): Font Awesome was replaced by Lucide icons (class oi oi-name)"
  foreach ($match in [regex]::Matches($source, '(?<![\w-])oi-([a-z0-9-]+)')) {
    $usedIcons[$match.Groups[1].Value] = $true
    Assert-True ($iconNames.ContainsKey($match.Groups[1].Value)) "$($file.Name): icon '$($match.Groups[1].Value)' is not in vendor/lucide/icons.css"
  }
}
foreach ($name in $iconNames.Keys) { Assert-True ($usedIcons.ContainsKey($name)) "vendor/lucide/icons.css: icon '$name' is not used" }
$shortcutTitles = @{ new = 'Ctrl\+N'; open = 'Ctrl\+O'; save = 'Ctrl\+S'; undo = 'Ctrl\+Z'; redo = 'Ctrl\+Y' }
foreach ($service in $services) {
  $page = Get-Content -Raw -Encoding UTF8 (Join-Path $Root "$($service.Path)/index.html")
  foreach ($match in [regex]::Matches($page, '<button[^>]*class="(tb-btn|tb-action|tb-chip|rail-btn|header-btn)[^>]*>')) {
    $tag = $match.Value
    if ($tag -match 'id="tb-overflow') { continue }
    Assert-True ($tag -match '\stitle="[^"]+"') "$($service.Path)/index.html: toolbar button needs a title: $tag"
    if ($tag -match 'data-office-command="(new|open|save|undo|redo)"') {
      Assert-True ($tag -match $shortcutTitles[$Matches[1]]) "$($service.Path)/index.html: title must show the shortcut: $tag"
    }
  }
}

if ($warnings.Count -gt 0) {
  Write-Host "WARNINGS"
  foreach ($warning in $warnings) {
    Write-Host "  - $warning"
  }
}

if ($failures.Count -gt 0) {
  Write-Host "FAILURES"
  foreach ($failure in $failures) {
    Write-Host "  - $failure"
  }
  exit 1
}

Write-Host "Static UI audit passed for $($services.Count) editors."

