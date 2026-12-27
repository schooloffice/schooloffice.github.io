param(
  [int]$Port = 4173,
  [string]$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path,
  # Необов'язковий журнал запитів без відповіді 200 і обірваних відповідей. Browser smoke
  # додає його до помилки сторінки: незавантажений скрипт інакше видно лише як ReferenceError.
  [string]$LogPath = '',
  # Скільки з'єднання може чекати на запит. Chrome відкриває спекулятивні з'єднання й
  # надсилає ними запит пізніше, тож закривати їх раніше за сам браузер не можна.
  [ValidateRange(1, 3600)]
  [int]$IdleTimeoutSeconds = 60,
  # Лише для офлайн-smoke: шляхи через кому, які сервер віддає як 404, і підмінена CACHE_VERSION
  # у sw.js. Так перевіряються часткова помилка кешу й неповне оновлення без копії репозиторію.
  [string]$FailPaths = '',
  [string]$CacheVersionOverride = '',
  # Лише для офлайн-smoke: позначка наприкінці кожного HTML, JS і CSS. Вона показує, з якої версії сайту файл.
  [ValidatePattern('^[a-z0-9-]*$')]
  [string]$ContentMarker = '',
  # Лише для офлайн-smoke: як Cloudflare Pages, переадресовує «…/index.html» на «…/».
  [switch]$CleanUrls,
  # Лише для browser smoke: sw.js віддається як 404, тож сторінки працюють без service worker.
  # Інакше встановлення SW посеред завантаження редактора перебирає на себе запити скриптів
  # (skipWaiting + clients.claim), паралельно тягне весь прекеш через цей однопотоковий сервер,
  # і невдалий запит усередині SW («Asset unavailable») пропускає скрипт сторінки — у CI це
  # проявлялося як «ArtModals is not defined» чи «FORMULA_ERRORS is not defined».
  # Офлайн-поведінку перевіряє run-offline-smoke.ps1 зі своїм сервером без цього прапорця.
  [switch]$DisableServiceWorker
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()

$mime = @{
  '.html' = 'text/html; charset=utf-8'
  '.css' = 'text/css; charset=utf-8'
  '.js' = 'application/javascript; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.png' = 'image/png'
  '.jpg' = 'image/jpeg'
  '.jpeg' = 'image/jpeg'
  '.webp' = 'image/webp'
  '.svg' = 'image/svg+xml'
  '.woff2' = 'font/woff2'
  '.ico' = 'image/x-icon'
  '.webmanifest' = 'application/manifest+json'
}

$rootPath = [IO.Path]::GetFullPath($Root).TrimEnd('\')
$rootPrefix = $rootPath + '\'
$failPathList = @($FailPaths -split ',' | ForEach-Object { $_.Trim().TrimStart('/') } | Where-Object { $_ })

# Ті самі заголовки, що їх Cloudflare бере з _headers. Сторінки тестів мають вбудовані скрипти, тож для
# tests/ їх не додаємо. Прочитано лише блок «/*»: інших у файлі немає.
$siteHeaders = -join (Get-Content -Encoding UTF8 -LiteralPath (Join-Path $rootPath '_headers') -ErrorAction SilentlyContinue |
  Where-Object { $_ -match '^\s+[\w-]+: ' } | ForEach-Object { $_.Trim() + "`r`n" })

function Write-RequestLog {
  param([string]$Message)

  if (-not $LogPath) { return }
  try {
    [IO.File]::AppendAllText($LogPath, ('{0:HH:mm:ss.fff} {1}{2}' -f (Get-Date), $Message, [Environment]::NewLine), [Text.UTF8Encoding]::new($false))
  } catch {
    # Журнал лише діагностичний: його помилка не зупиняє сервер.
  }
}

function Send-Response {
  param(
    [System.Net.Sockets.Socket]$Socket,
    [int]$Status,
    [string]$StatusText,
    [byte[]]$Body,
    [string]$ContentType = 'text/plain; charset=utf-8',
    [string]$Location = '',
    [string]$ExtraHeaders = ''
  )

  $locationHeader = if ($Location) { "Location: $Location`r`n" } else { '' }
  $connectionHeader = if ($script:keepAlive) { 'keep-alive' } else { 'close' }
  $headers = "HTTP/1.1 $Status $StatusText`r`n${locationHeader}${ExtraHeaders}Content-Type: $ContentType`r`nContent-Length: $($Body.Length)`r`nCache-Control: no-store`r`nConnection: $connectionHeader`r`n`r`n"
  $headerBytes = [Text.Encoding]::ASCII.GetBytes($headers)
  # Заголовки й тіло одним записом: окремі дрібні записи в постійному з'єднанні чекали б на підтвердження.
  $message = New-Object byte[] ($headerBytes.Length + $Body.Length)
  [Buffer]::BlockCopy($headerBytes, 0, $message, 0, $headerBytes.Length)
  [Buffer]::BlockCopy($Body, 0, $message, $headerBytes.Length, $Body.Length)
  $sent = 0
  while ($sent -lt $message.Length) {
    $sent += $Socket.Send($message, $sent, $message.Length - $sent, [System.Net.Sockets.SocketFlags]::None)
  }
}

function Send-Text {
  param([System.Net.Sockets.Socket]$Socket, [int]$Status, [string]$StatusText)
  Send-Response $Socket $Status $StatusText ([Text.Encoding]::UTF8.GetBytes($StatusText))
}

function Invoke-Request {
  param(
    [System.Net.Sockets.Socket]$Socket,
    [string]$Request
  )

  $firstLine = ($Request -split "`r?`n")[0]
  if ($firstLine -notmatch '^GET\s+([^\s]+)\s+HTTP/') {
    Write-RequestLog "405 $firstLine"
    Send-Text $Socket 405 'Method Not Allowed'
    return
  }

  $urlPath = ($matches[1] -split '\?')[0]
  $requestPath = [Uri]::UnescapeDataString($urlPath.TrimStart('/'))
  if ([string]::IsNullOrWhiteSpace($requestPath)) { $requestPath = 'index.html' }
  if ($DisableServiceWorker -and $requestPath -eq 'sw.js') {
    Send-Text $Socket 404 'Not Found'
    return
  }
  if ($failPathList -contains $requestPath) {
    Write-RequestLog "404 (simulated) GET $urlPath"
    Send-Text $Socket 404 'Not Found'
    return
  }
  if ($CleanUrls -and $urlPath -match '^(.*/)index\.html$') {
    Send-Response $Socket 308 'Permanent Redirect' ([byte[]]@()) 'text/plain; charset=utf-8' $matches[1]
    return
  }
  $fullPath = [IO.Path]::GetFullPath([IO.Path]::Combine($rootPath, ($requestPath -replace '/', [IO.Path]::DirectorySeparatorChar)))

  if (-not $fullPath.StartsWith($rootPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    Write-RequestLog "403 GET $urlPath"
    Send-Text $Socket 403 'Forbidden'
    return
  }

  if ([IO.Directory]::Exists($fullPath)) {
    $fullPath = [IO.Path]::Combine($fullPath, 'index.html')
  }

  if (-not [IO.File]::Exists($fullPath)) {
    Write-RequestLog "404 GET $urlPath"
    Send-Text $Socket 404 'Not Found'
    return
  }

  $bytes = [IO.File]::ReadAllBytes($fullPath)
  if ($CacheVersionOverride -and $requestPath -eq 'sw.js') {
    $workerSource = [Text.Encoding]::UTF8.GetString($bytes) -replace "const CACHE_VERSION = '[^']+';", "const CACHE_VERSION = '$CacheVersionOverride';"
    $bytes = [Text.UTF8Encoding]::new($false).GetBytes($workerSource)
  }
  $ext = [IO.Path]::GetExtension($fullPath).ToLowerInvariant()
  if ($ContentMarker -and $ext -in @('.html', '.js', '.css')) {
    $marker = "office-content-$ContentMarker"
    $comment = if ($ext -eq '.html') { "`n<!-- $marker -->" } else { "`n/* $marker */" }
    $bytes = $bytes + [Text.Encoding]::UTF8.GetBytes($comment)
  }
  $contentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
  try {
    $extraHeaders = if ($requestPath -like 'tests/*') { '' } else { $siteHeaders }
    Send-Response $Socket 200 'OK' $bytes $contentType '' $extraHeaders
  } catch {
    Write-RequestLog "aborted GET ${urlPath}: $($_.Exception.GetBaseException().Message)"
    $script:keepAlive = $false
  }
}

# Однопотоковий цикл на Socket.Select: сервер читає лише з'єднання, у яких уже є дані, і не
# чекає на порожні. Раніше блокуюче читання спекулятивного з'єднання Chrome затримувало всі
# інші запити до 3 с, а після тайм-ауту закривало сокет, яким браузер згодом надсилав запит, —
# скрипт сторінки лишався незавантаженим і проявлявся як ReferenceError.
#
# З'єднання постійні (keep-alive). Коли сервер закривав їх після кожного файлу, закритий порт ще кілька
# хвилин лишався зайнятим (TIME_WAIT). Кілька прогонів поспіль забирали всі порти Windows, Chrome діставав
# net::ERR_NO_BUFFER_SPACE, і якийсь скрипт редактора не завантажувався.
$keepAlive = $false
$connections = New-Object 'System.Collections.Generic.Dictionary[System.Net.Sockets.Socket,object]'
$chunk = New-Object byte[] 8192

function Close-Connection {
  param([System.Net.Sockets.Socket]$Socket)

  [void]$connections.Remove($Socket)
  try { $Socket.Shutdown([System.Net.Sockets.SocketShutdown]::Send) } catch { }
  try { $Socket.Close() } catch { }
}

$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Parse('127.0.0.1'), $Port)
$listener.Start()
Write-Host "Serving $rootPath at http://127.0.0.1:$Port/"

try {
  while ($true) {
    $readable = New-Object System.Collections.ArrayList
    [void]$readable.Add($listener.Server)
    foreach ($socket in $connections.Keys) { [void]$readable.Add($socket) }
    [System.Net.Sockets.Socket]::Select($readable, $null, $null, 250000)
    $now = [DateTime]::UtcNow

    foreach ($socket in $readable) {
      if ($socket -eq $listener.Server) {
        while ($listener.Pending()) {
          $accepted = $listener.AcceptSocket()
          $accepted.SendTimeout = 30000
          $accepted.NoDelay = $true
          $connections[$accepted] = [pscustomobject]@{ Buffer = New-Object System.IO.MemoryStream; LastActivity = $now }
        }
        continue
      }

      $state = $null
      if (-not $connections.TryGetValue($socket, [ref]$state)) { continue }
      try {
        $read = $socket.Receive($chunk)
        if ($read -le 0) {
          # Клієнт закрив з'єднання, так і не надіславши запит (невикористане спекулятивне).
          Close-Connection $socket
          continue
        }

        $state.Buffer.Write($chunk, 0, $read)
        $state.LastActivity = $now
        $request = [Text.Encoding]::ASCII.GetString($state.Buffer.GetBuffer(), 0, [int]$state.Buffer.Length)
        $requestEnd = $request.IndexOf("`r`n`r`n")
        if ($requestEnd -lt 0) {
          if ($state.Buffer.Length -gt 65536) {
            Write-RequestLog '431 request headers too large'
            $script:keepAlive = $false
            Send-Text $socket 431 'Request Header Fields Too Large'
            Close-Connection $socket
          }
          continue
        }

        # Інший метод може мати тіло, якого сервер не читає, а два запити в одному пакеті браузер не шле:
        # в обох випадках відповідаємо й закриваємо з'єднання.
        $script:keepAlive = $request.StartsWith('GET ') -and $requestEnd + 4 -eq $request.Length -and $request -notmatch '(?im)^Connection:\s*close'
        $state.Buffer.SetLength(0)
        Invoke-Request $socket $request.Substring(0, $requestEnd)
        if (-not $script:keepAlive) { Close-Connection $socket }
      } catch {
        # Помилка одного з'єднання (обрив клієнтом тощо) не зупиняє сервер.
        Write-RequestLog "connection error: $($_.Exception.GetBaseException().Message)"
        Close-Connection $socket
      }
    }

    foreach ($socket in @($connections.Keys)) {
      if (($now - $connections[$socket].LastActivity).TotalSeconds -gt $IdleTimeoutSeconds) {
        Close-Connection $socket
      }
    }
  }
}
finally {
  foreach ($socket in @($connections.Keys)) { Close-Connection $socket }
  $listener.Stop()
}
