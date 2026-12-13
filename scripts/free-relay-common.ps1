function Get-SanmaoFreeRelayStateRoot {
  param([Parameter(Mandatory = $true)][string]$Root)
  $launcherCommonPath = Join-Path (Split-Path -Parent $PSCommandPath) 'launcher-common.ps1'
  if (Test-Path -LiteralPath $launcherCommonPath) { . $launcherCommonPath }
  $dataDir = if (Get-Command Resolve-SanmaoDataDir -ErrorAction SilentlyContinue) { Resolve-SanmaoDataDir -Root $Root } else { Join-Path $Root '.data' }
  return (Join-Path $dataDir 'free-relay')
}

function Clear-SanmaoStaleQuickTunnelUrl {
  if ($env:SANMAO_MEDIA_RELAY_URL -match '^https://[a-z0-9-]+\.trycloudflare\.com/?$') {
    Remove-Item Env:SANMAO_MEDIA_RELAY_URL -ErrorAction SilentlyContinue
    return $true
  }
  return $false
}
function Test-SanmaoFreeRelayRequested {
  param(
    [bool]$MediaRelayRequired,
    [bool]$SharedMediaRelayConfigured,
    [bool]$ExplicitMediaRelayConfigured = $false
  )

  # Keep a free quick tunnel in standby whenever the application needs public
  # media URLs. The configured shared relay remains the primary route; the
  # tunnel is used only when the shared route cannot be reached. An explicit
  # user relay is respected and does not get silently replaced.
  return $MediaRelayRequired -and -not $ExplicitMediaRelayConfigured
}

function Initialize-SanmaoFreeRelayUploadToken {
  if ([string]::IsNullOrWhiteSpace($env:SANMAO_MEDIA_RELAY_UPLOAD_TOKEN)) {
    $bytes = New-Object byte[] 32
    $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $generator.GetBytes($bytes) } finally { $generator.Dispose() }
    $env:SANMAO_MEDIA_RELAY_UPLOAD_TOKEN = [System.BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
  }
  return $true
}

function Get-SanmaoFreeRelayRetryDelaySeconds {  param([Parameter(Mandatory = $true)][int]$FailureCount)

  if ($FailureCount -le 0) { return 0 }
  switch ([Math]::Min($FailureCount, 5)) {
    1 { return 30 }
    2 { return 60 }
    3 { return 120 }
    4 { return 240 }
    default { return 300 }
  }
}

function Test-SanmaoFreeRelayRetryDue {
  param(
    [Parameter(Mandatory = $true)][datetime]$Now,
    [Parameter(Mandatory = $true)][datetime]$NextRetryAt
  )

  return $Now -ge $NextRetryAt
}
function Get-SanmaoFreeRelayPreferencePath {
  param([Parameter(Mandatory = $true)][string]$Root)

  return (Join-Path (Get-SanmaoFreeRelayStateRoot -Root $Root) 'enabled')
}

function Test-SanmaoFreeRelayPreference {
  param([Parameter(Mandatory = $true)][string]$Root)

  return Test-Path -LiteralPath (Get-SanmaoFreeRelayPreferencePath -Root $Root) -PathType Leaf
}

function Set-SanmaoFreeRelayPreference {
  param([Parameter(Mandatory = $true)][string]$Root)

  $stateRoot = Get-SanmaoFreeRelayStateRoot -Root $Root
  New-Item -ItemType Directory -Force -Path $stateRoot | Out-Null
  [System.IO.File]::WriteAllText((Get-SanmaoFreeRelayPreferencePath -Root $Root), "enabled`n", [System.Text.Encoding]::ASCII)
}

function Stop-SanmaoFreeRelayTunnel {
  param([Parameter(Mandatory = $true)][string]$Root)

  $stateRoot = Get-SanmaoFreeRelayStateRoot -Root $Root
  $pidPath = Join-Path $stateRoot 'cloudflared.pid'
  $pidValue = 0
  try { $pidValue = [int](Get-Content -LiteralPath $pidPath -Raw -ErrorAction Stop).Trim() } catch {}

  if ($pidValue -gt 0) {
    $process = Get-Process -Id $pidValue -ErrorAction SilentlyContinue
    if ($process -and $process.ProcessName -match '^cloudflared') {
      try { Stop-Process -Id $pidValue -Force -ErrorAction SilentlyContinue } catch {}
    }
  }
  Remove-Item -LiteralPath (Join-Path $stateRoot 'cloudflared.pid'), (Join-Path $stateRoot 'public-url.txt') -Force -ErrorAction SilentlyContinue
}

function Stop-SanmaoFreeRelayWatch {
  param([Parameter(Mandatory = $true)][string]$Root)

  $escapedRoot = [regex]::Escape($Root)
  $watchers = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.ProcessId -ne $PID -and
    $_.CommandLine -and
    $_.CommandLine -match 'free-relay-watch\.ps1' -and
    $_.CommandLine -match $escapedRoot
  })
  foreach ($watcher in $watchers) {
    try { Stop-Process -Id $watcher.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
    try { & taskkill.exe /PID $watcher.ProcessId /T /F 2>$null | Out-Null } catch {}
  }
  return $watchers.Count
}

function Get-SanmaoFreeRelayPublicUrl {
  param([Parameter(Mandatory = $true)][string]$Root)

  $urlPath = Join-Path (Get-SanmaoFreeRelayStateRoot -Root $Root) 'public-url.txt'
  try {
    $value = (Get-Content -LiteralPath $urlPath -Raw -ErrorAction Stop).Trim().TrimEnd('/')
    if ($value -match '^https://[a-z0-9-]+\.trycloudflare\.com$') { return $value }
  } catch {}
  return ''
}

function Test-SanmaoFreeRelayTunnel {
  param([Parameter(Mandatory = $true)][string]$Root)

  $stateRoot = Get-SanmaoFreeRelayStateRoot -Root $Root
  $pidPath = Join-Path $stateRoot 'cloudflared.pid'
  $urlPath = Join-Path $stateRoot 'public-url.txt'
  $pidValue = 0
  try { $pidValue = [int](Get-Content -LiteralPath $pidPath -Raw -ErrorAction Stop).Trim() } catch { return $false }
  if ($pidValue -le 0 -or -not (Test-Path -LiteralPath $urlPath)) { return $false }
  $process = Get-Process -Id $pidValue -ErrorAction SilentlyContinue
  return [bool]($process -and $process.ProcessName -match '^cloudflared' -and (Get-SanmaoFreeRelayPublicUrl -Root $Root))
}

function Test-SanmaoFreeRelayReachable {
  param(
    [Parameter(Mandatory = $true)][string]$Root,
    [string]$PublicUrl = ''
  )

  $publicUrl = if ($PublicUrl) { $PublicUrl } else { Get-SanmaoFreeRelayPublicUrl -Root $Root }
  if (-not $publicUrl) { return $false }
  $response = $null
  $reader = $null
  try {
    $request = [System.Net.HttpWebRequest]::Create("$publicUrl/api/health")
    $request.Proxy = $null
    $request.Timeout = 5000
    $request.ReadWriteTimeout = 5000
    $response = $request.GetResponse()
    if ([int]$response.StatusCode -lt 200 -or [int]$response.StatusCode -ge 300) { return $false }
    $reader = New-Object System.IO.StreamReader($response.GetResponseStream(), [System.Text.Encoding]::UTF8)
    $content = $reader.ReadToEnd()
    return $content -match '"service"\s*:\s*"sanmao-ai-studio"' -and $content -match '"ok"\s*:\s*true'
  } catch {
    return $false
  } finally {
    if ($reader) { $reader.Dispose() }
    if ($response) { $response.Close() }
  }
}

function Get-SanmaoCloudflaredExecutable {
  param([Parameter(Mandatory = $true)][string]$Root)

  $binaryRoot = Join-Path (Split-Path -Parent (Get-SanmaoFreeRelayStateRoot -Root $Root)) 'bin'
  $localPath = Join-Path $binaryRoot 'cloudflared.exe'
  if (Test-Path -LiteralPath $localPath) { return $localPath }
  $installed = Get-Command cloudflared.exe -ErrorAction SilentlyContinue
  if ($installed) { return $installed.Source }

  New-Item -ItemType Directory -Force -Path $binaryRoot | Out-Null
  $architecture = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
  $asset = if ($architecture -match 'ARM64') { 'cloudflared-windows-arm64.exe' } elseif ($architecture -match '86$|x86') { 'cloudflared-windows-386.exe' } else { 'cloudflared-windows-amd64.exe' }
  $downloadUrl = "https://github.com/cloudflare/cloudflared/releases/latest/download/$asset"
  $downloadUrls = @(
    "https://ghfast.top/$downloadUrl",
    $downloadUrl,
    "https://ghproxy.net/$downloadUrl"
  )
  $temporary = "$localPath.download"
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  foreach ($candidate in $downloadUrls) {
    try {
      Invoke-WebRequest -UseBasicParsing -Uri $candidate -OutFile $temporary -TimeoutSec 45
      if (-not (Test-Path -LiteralPath $temporary) -or (Get-Item -LiteralPath $temporary).Length -lt 1MB) { throw 'download incomplete' }
      Move-Item -LiteralPath $temporary -Destination $localPath -Force
      return $localPath
    } catch {
      Remove-Item -LiteralPath $temporary -Force -ErrorAction SilentlyContinue
    }
  }
  Write-Warning "免费临时通道组件下载失败；文本和普通图片功能仍可使用。($downloadUrl)"
  return $null
}

function Start-SanmaoFreeRelayTunnel {
  param(
    [Parameter(Mandatory = $true)][string]$Root,
    [Parameter(Mandatory = $true)][int]$OriginPort
  )

  Stop-SanmaoFreeRelayTunnel -Root $Root
  $stateRoot = Get-SanmaoFreeRelayStateRoot -Root $Root
  New-Item -ItemType Directory -Force -Path $stateRoot | Out-Null
  $cloudflared = Get-SanmaoCloudflaredExecutable -Root $Root
  if (-not $cloudflared) { return $null }

  $stdoutPath = Join-Path $stateRoot 'cloudflared.out.log'
  $stderrPath = Join-Path $stateRoot 'cloudflared.err.log'
  Remove-Item -LiteralPath $stdoutPath, $stderrPath -Force -ErrorAction SilentlyContinue
  # QUIC is unreliable on a number of Windows networks. HTTP/2 over TCP is a
  # little less aggressive, but keeps the quick tunnel reachable instead of
  # repeatedly returning a URL whose edge connection is dead.
  try {
    $process = Start-Process `
      -FilePath $cloudflared `
      -ArgumentList @('tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', "http://127.0.0.1:$OriginPort") `
      -WorkingDirectory $Root `
      -WindowStyle Hidden `
      -RedirectStandardOutput $stdoutPath `
      -RedirectStandardError $stderrPath `
      -PassThru
    Set-Content -LiteralPath (Join-Path $stateRoot 'cloudflared.pid') -Value ([string]$process.Id) -Encoding ASCII
  } catch {
    Write-Warning '免费临时通道启动失败；文本和普通图片功能仍可使用。'
    return $null
  }

  for ($attempt = 0; $attempt -lt 90; $attempt++) {
    if ($process.HasExited) { break }
    $log = @(
      (Get-Content -LiteralPath $stdoutPath -Raw -ErrorAction SilentlyContinue),
      (Get-Content -LiteralPath $stderrPath -Raw -ErrorAction SilentlyContinue)
    ) -join "`n"
    $match = [regex]::Match($log, 'https://[a-z0-9-]+\.trycloudflare\.com', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
    if ($match.Success) {
      $publicUrl = $match.Value.TrimEnd('/')
      # Probe the candidate directly; the app must not see it until healthy.
      $reachable = $false
      # Cloudflare may publish the hostname before its edge route is reachable.
      # Keep the connected tunnel alive for a bounded propagation window instead
      # of discarding it after a few fast probes.
      $probeDeadline = (Get-Date).AddSeconds(90)
      while ((Get-Date) -lt $probeDeadline) {
        if ($process.HasExited) { break }
        if (Test-SanmaoFreeRelayReachable -Root $Root -PublicUrl $publicUrl) { $reachable = $true; break }
        $remainingMs = [int][Math]::Max(0, ($probeDeadline - (Get-Date)).TotalMilliseconds)
        if ($remainingMs -gt 0) { Start-Sleep -Milliseconds ([Math]::Min(1000, $remainingMs)) }
      }
      if ($reachable) {
        Set-Content -LiteralPath (Join-Path $stateRoot 'public-url.txt') -Value $publicUrl -Encoding ASCII
        return [pscustomobject]@{ ProcessId = $process.Id; PublicUrl = $publicUrl }
      }
      try { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue } catch {}
      Remove-Item -LiteralPath (Join-Path $stateRoot 'cloudflared.pid'), (Join-Path $stateRoot 'public-url.txt') -Force -ErrorAction SilentlyContinue
      Write-Warning '免费临时通道地址不可达；正在重新尝试。'
      return $null
    }
    Start-Sleep -Milliseconds 500
  }

  try { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue } catch {}
  Remove-Item -LiteralPath (Join-Path $stateRoot 'cloudflared.pid'), (Join-Path $stateRoot 'public-url.txt') -Force -ErrorAction SilentlyContinue
  Write-Warning '免费临时通道没有返回地址；文本和普通图片功能仍可使用。'
  return $null
}
