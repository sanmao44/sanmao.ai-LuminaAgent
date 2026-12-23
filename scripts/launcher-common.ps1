# Shared Windows launcher helpers for SANMAO.AI start.ps1 / stop.ps1.
# This file is dot-sourced. Call Initialize-SanmaoLauncher before using the
# functions below.

function Initialize-SanmaoLauncher {
  param(
    [Parameter(Mandatory = $true)][string]$Root,
    [int]$PortStart = 3210,
    [int]$PortEnd = 3220,
    [int]$LegacyPortStart = 3000,
    [int]$LegacyPortEnd = 3010,
    [string]$LogPath
  )

  $script:LauncherRoot = $Root.TrimEnd('\', '/')
  $script:LauncherPortStart = $PortStart
  $script:LauncherPortEnd = $PortEnd
  $script:LauncherLegacyPortStart = $LegacyPortStart
  $script:LauncherLegacyPortEnd = $LegacyPortEnd
  $script:LauncherLogPath = $LogPath

  if ($script:LauncherLogPath) {
    try {
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $script:LauncherLogPath) | Out-Null
    } catch {}
  }
}

function Resolve-SanmaoDataDir {
  param([Parameter(Mandatory = $true)][string]$Root)

  $configured = [string]$env:SANMAO_DATA_DIR
  if (-not [string]::IsNullOrWhiteSpace($configured)) {
    if ([System.IO.Path]::IsPathRooted($configured)) { return [System.IO.Path]::GetFullPath($configured) }
    return [System.IO.Path]::GetFullPath((Join-Path $Root $configured))
  }

  $portable = [string]$env:SANMAO_PORTABLE -match '^(?i:1|true|yes|on)$' -or
    ([string]$env:SANMAO_DATA_MODE).Trim().ToLowerInvariant() -eq 'portable'
  if ($portable) { return [System.IO.Path]::GetFullPath((Join-Path $Root 'data')) }

  $installed = ([string]$env:SANMAO_INSTALL_MODE).Trim().ToLowerInvariant() -eq 'installed' -or
    [string]$env:SANMAO_INSTALLED -match '^(?i:1|true|yes|on)$'
  if ($installed) {
    $localAppData = [string]$env:LOCALAPPDATA
    if ([string]::IsNullOrWhiteSpace($localAppData)) {
      $localAppData = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'SANMAO.AI'
    } else {
      $localAppData = Join-Path $localAppData 'SANMAO.AI'
    }
    return [System.IO.Path]::GetFullPath($localAppData)
  }

  return [System.IO.Path]::GetFullPath((Join-Path $Root '.data'))
}

function Resolve-SanmaoProviderConfigDir {
  param([Parameter(Mandatory = $true)][string]$Root)

  $configured = [string]$env:SANMAO_PROVIDER_CONFIG_DIR
  if ([string]::IsNullOrWhiteSpace($configured)) { $configured = [string]$env:SANMAO_DATA_DIR }
  if (-not [string]::IsNullOrWhiteSpace($configured)) {
    if ([System.IO.Path]::IsPathRooted($configured)) { return [System.IO.Path]::GetFullPath($configured) }
    return [System.IO.Path]::GetFullPath((Join-Path $Root $configured))
  }

  $portable = [string]$env:SANMAO_PORTABLE -match '^(?i:1|true|yes|on)$' -or
    ([string]$env:SANMAO_DATA_MODE).Trim().ToLowerInvariant() -eq 'portable'
  $installed = ([string]$env:SANMAO_INSTALL_MODE).Trim().ToLowerInvariant() -eq 'installed' -or
    [string]$env:SANMAO_INSTALLED -match '^(?i:1|true|yes|on)$'
  if ($portable -or $installed) { return Resolve-SanmaoDataDir -Root $Root }

  try {
    $commonDir = & git -C $Root rev-parse --git-common-dir 2>$null
    $gitExitCode = $LASTEXITCODE
    $commonDir = [string](@($commonDir | Select-Object -First 1))
    if ($gitExitCode -eq 0 -and -not [string]::IsNullOrWhiteSpace($commonDir)) {
      if (-not [System.IO.Path]::IsPathRooted($commonDir)) { $commonDir = Join-Path $Root $commonDir }
      $commonDir = [System.IO.Path]::GetFullPath($commonDir.Trim())
      if ([System.IO.Path]::GetFileName($commonDir).TrimEnd('\', '/') -ieq '.git') {
        return Join-Path (Split-Path -Parent $commonDir) '.data'
      }
    }
  } catch {}

  return Join-Path $Root '.data'
}

function Test-SanmaoOperationLockStale {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [int]$MaxAgeMs = 600000
  )

  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
  try {
    $ageMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - ([DateTimeOffset](Get-Item -LiteralPath $Path -ErrorAction Stop).LastWriteTimeUtc).ToUnixTimeMilliseconds()
    if ($ageMs -le $MaxAgeMs) { return $false }
    try {
      $lock = Get-Content -LiteralPath $Path -Raw -ErrorAction Stop | ConvertFrom-Json
      $ownerPid = [int]$lock.pid
      if ($ownerPid -gt 0 -and (Get-Process -Id $ownerPid -ErrorAction SilentlyContinue)) { return $false }
    } catch {}
    return $true
  } catch {
    return $false
  }
}

function Read-SanmaoLauncherTextFile {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [long]$MaxBytes = 1048576
  )

  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return '' }
  $stream = $null
  try {
    $stream = [System.IO.File]::Open(
      $Path,
      [System.IO.FileMode]::Open,
      [System.IO.FileAccess]::Read,
      [System.IO.FileShare]::ReadWrite -bor [System.IO.FileShare]::Delete
    )
    if ($stream.Length -le 0) { return '' }

    $offset = [Math]::Max(0L, $stream.Length - [Math]::Max(4096L, $MaxBytes))
    $length = [int]($stream.Length - $offset)
    $bytes = New-Object 'System.Byte[]' $length
    $stream.Seek($offset, [System.IO.SeekOrigin]::Begin) | Out-Null
    $readTotal = 0
    while ($readTotal -lt $length) {
      $read = $stream.Read($bytes, $readTotal, $length - $readTotal)
      if ($read -le 0) { break }
      $readTotal += $read
    }
    if ($readTotal -le 0) { return '' }
    if ($readTotal -lt $length) { $bytes = $bytes[0..($readTotal - 1)] }

    if ($offset -gt 0) {
      $lineBreak = [Array]::IndexOf($bytes, [byte]10)
      if ($lineBreak -lt 0) { return '' }
      if ($lineBreak + 1 -lt $bytes.Length) {
        $tail = New-Object 'System.Byte[]' ($bytes.Length - $lineBreak - 1)
        [Array]::Copy($bytes, $lineBreak + 1, $tail, 0, $tail.Length)
        $bytes = $tail
      }
    }

    $encoding = $null
    $skip = 0
    if ($offset -eq 0 -and $bytes.Length -ge 3 -and $bytes[0] -eq 239 -and $bytes[1] -eq 187 -and $bytes[2] -eq 191) {
      $encoding = New-Object System.Text.UTF8Encoding($false, $true)
      $skip = 3
    } elseif ($offset -eq 0 -and $bytes.Length -ge 2 -and $bytes[0] -eq 255 -and $bytes[1] -eq 254) {
      $encoding = [System.Text.Encoding]::Unicode
      $skip = 2
    } elseif ($offset -eq 0 -and $bytes.Length -ge 2 -and $bytes[0] -eq 254 -and $bytes[1] -eq 255) {
      $encoding = [System.Text.Encoding]::BigEndianUnicode
      $skip = 2
    }

    if ($encoding) {
      return $encoding.GetString($bytes, $skip, $bytes.Length - $skip)
    }

    $utf8 = New-Object System.Text.UTF8Encoding($false, $true)
    try {
      return $utf8.GetString($bytes)
    } catch {
      try { $legacyEncoding = [System.Text.Encoding]::GetEncoding(936) }
      catch { $legacyEncoding = [System.Text.Encoding]::Default }
      return $legacyEncoding.GetString($bytes)
    }
  } finally {
    if ($stream) { $stream.Dispose() }
  }
}

function Get-SanmaoLauncherFailureReason([string]$Text) {
  if ([string]::IsNullOrWhiteSpace($Text)) { return '' }
  $lines = @($Text -split '\r?\n')
  for ($index = $lines.Count - 1; $index -ge 0; $index--) {
    if ([string]$lines[$index] -match '^\s*启动失败[：:]\s*(.+?)\s*$') {
      return $matches[1].Trim()
    }
  }
  return ''
}
function Get-SanmaoRuntimeOperationSnapshot {
  param(
    [Parameter(Mandatory = $true)][string]$LockPath,
    [Parameter(Mandatory = $true)][string]$RestartStatusPath,
    [int]$StaleAfterMs = 600000
  )

  if (-not (Test-Path -LiteralPath $LockPath -PathType Leaf)) { return $null }
  try {
    $lock = Get-Content -LiteralPath $LockPath -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json
    $lockItem = Get-Item -LiteralPath $LockPath -ErrorAction Stop
    $ageMs = [Math]::Max(0, ([DateTimeOffset]::UtcNow - $lockItem.LastWriteTimeUtc).TotalMilliseconds)
    $ownerPid = 0
    try { $ownerPid = [int]$lock.pid } catch {}
    $owner = if ($ownerPid -gt 0) { Get-Process -Id $ownerPid -ErrorAction SilentlyContinue } else { $null }

    $status = $null
    try {
      if (Test-Path -LiteralPath $RestartStatusPath -PathType Leaf) {
        $status = Get-Content -LiteralPath $RestartStatusPath -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json
      }
    } catch {}
    $statusMatches = $status -and $lock.operationId -and [string]$status.operationId -eq [string]$lock.operationId
    $state = if ($statusMatches) { [string]$status.state } else { '' }
    $progressPercent = 0
    if ($statusMatches) { try { $progressPercent = [Math]::Max(0, [Math]::Min(100, [int]$status.progressPercent)) } catch {} }
    $progressMessage = if ($statusMatches) { [string]$status.progressMessage } else { '' }
    $targetMode = if ($statusMatches) { [string]$status.targetMode } else { '' }

    $abandonedStartingRestart = $false
    if ($statusMatches -and [string]$lock.kind -eq 'restart' -and $state -eq 'starting' -and $owner -and $owner.ProcessName -eq 'node') {
      try {
        $startedAt = [DateTimeOffset]::Parse([string]$status.startedAt).ToUniversalTime()
        if (([DateTimeOffset]::UtcNow - $startedAt).TotalMilliseconds -ge $StaleAfterMs) {
          $dataDir = Split-Path -Parent (Split-Path -Parent $LockPath)
          $drainPath = Join-Path $dataDir 'runtime-draining.json'
          $drain = Get-Content -LiteralPath $drainPath -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json
          $drainMatches = [string]$drain.operationId -eq [string]$lock.operationId -and [int]$drain.pid -eq $ownerPid
          if ($drainMatches) {
            $requestDir = Join-Path $dataDir 'runtime-requests'
            $hasActiveRequest = $false
            foreach ($requestFile in @(Get-ChildItem -LiteralPath $requestDir -Filter '*.json' -File -ErrorAction SilentlyContinue)) {
              $request = $null
              try { $request = Get-Content -LiteralPath $requestFile.FullName -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json } catch {}
              $requestPid = 0
              try { $requestPid = [int]$request.pid } catch {}
              if ($requestPid -gt 0 -and (Get-Process -Id $requestPid -ErrorAction SilentlyContinue)) {
                $hasActiveRequest = $true
                break
              }
            }
            $abandonedStartingRestart = -not $hasActiveRequest
          }
        }
      } catch {}
    }
    $active = (-not $abandonedStartingRestart) -and ($owner -or $ageMs -lt $StaleAfterMs)
    return [pscustomobject]@{
      Active = [bool]$active
      Kind = [string]$lock.kind
      State = $state
      TargetMode = $targetMode
      ProgressPercent = $progressPercent
      ProgressMessage = $progressMessage
    }
  } catch {
    return $null
  }
}
function Write-SanmaoLauncherLog {
  param(
    [Parameter(Mandatory = $true)][string]$Message,
    [string]$Level = 'INFO'
  )

  if (-not $script:LauncherLogPath) { return }
  try {
    $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff')] [$Level] $Message"
    Add-Content -LiteralPath $script:LauncherLogPath -Value $line -Encoding UTF8
    $lines = @(Get-Content -LiteralPath $script:LauncherLogPath -ErrorAction Stop)
    if ($lines.Count -gt 200) {
      $lines = $lines[($lines.Count - 200)..($lines.Count - 1)]
      $lines | Set-Content -LiteralPath $script:LauncherLogPath -Encoding UTF8
    }
  } catch {}
}

function Get-SanmaoOwningPidsByPort {
  param([int]$Port)

  $pids = @()
  if (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue) {
    try {
      $pids = @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction Stop |
        ForEach-Object { [int]$_.OwningProcess } |
        Where-Object { $_ -gt 0 } |
        Sort-Object -Unique)
      return $pids
    } catch {}
  }

  try {
    $lines = @(& netstat.exe -ano -p tcp 2>$null)
    foreach ($line in $lines) {
      if ($line -match 'LISTENING' -and $line -match ":$Port\s") {
        if ($line -match '\s(\d+)\s*$') {
          $pids += [int]$Matches[1]
        }
      }
    }
  } catch {}

  return @($pids | Where-Object { $_ -gt 0 } | Sort-Object -Unique)
}

function Get-SanmaoListeningPorts {
  try {
    return @(Get-NetTCPConnection -State Listen -ErrorAction Stop |
      Select-Object -ExpandProperty LocalPort -Unique |
      ForEach-Object { [int]$_ })
  } catch {}

  try {
    $ports = @([System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() |
      ForEach-Object { [int]$_.Port })
    return @($ports | Sort-Object -Unique)
  } catch {
    return @()
  }
}

function Invoke-SanmaoLocalHttp {
  param(
    [int]$Port,
    [string]$Path = '/api/health',
    [int]$TimeoutMs = 1200
  )

  try {
    $request = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$Port$Path")
    $request.Proxy = $null
    $request.Timeout = $TimeoutMs
    $request.ReadWriteTimeout = $TimeoutMs
    $request.UserAgent = 'SANMAO.AI Launcher'
    $response = $request.GetResponse()
    try {
      $reader = New-Object System.IO.StreamReader($response.GetResponseStream(), [System.Text.Encoding]::UTF8)
      $content = $reader.ReadToEnd()
      return @{ Ok = $true; StatusCode = [int]$response.StatusCode; Content = $content }
    } finally {
      if ($response) { $response.Close() }
    }
  } catch {
    return @{ Ok = $false; StatusCode = 0; Content = '' }
  }
}

function Test-SanmaoHealthEndpoint {
  param([int]$Port)

  $health = Invoke-SanmaoLocalHttp -Port $Port -Path '/api/health' -TimeoutMs 1000
  if ($health.Ok -and $health.StatusCode -ge 200 -and $health.StatusCode -lt 500) {
    if ($health.Content -match '"service"\s*:\s*"sanmao-ai-studio"') { return $true }
  }

  $state = Invoke-SanmaoLocalHttp -Port $Port -Path '/api/state' -TimeoutMs 1000
  if ($state.Ok -and $state.StatusCode -ge 200 -and $state.StatusCode -lt 500) {
    if ($state.Content -match '"providers"' -and $state.Content -match '"models"' -and $state.Content -match '"settings"') {
      return $true
    }
  }

  return $false
}

function Test-SanmaoOwnedCommandLine {
  param(
    [int]$Port,
    [string]$CommandLine
  )

  if (-not $CommandLine) { return $false }
  $escapedRoot = [regex]::Escape($script:LauncherRoot)
  $absoluteNextPathPattern = "(?i)$escapedRoot[\\/]node_modules[\\/](?:\.bin[\\/]+\.\.[\\/]+)?next[\\/]dist[\\/]bin[\\/]next"
  $relativeNextPathPattern = '(?i)(?:^|["\s])(?:\.[\\/])?node_modules[\\/](?:\.bin[\\/]+\.\.[\\/]+)?next[\\/]dist[\\/]bin[\\/]next(?=\s|["$]|$)'
  $commandPattern = '(?i)(?:^|\s)(?:start|dev)(?=\s|$)'
  $portPattern = '(?i)(?:^|\s)(?:-p|--port)(?:\s+|=)' + [regex]::Escape("$Port") + '(?=\s|$)'

  if ($CommandLine -notmatch $commandPattern) { return $false }
  if ($CommandLine -notmatch $portPattern) { return $false }
  if ($CommandLine -match $absoluteNextPathPattern) { return $true }

  if ($CommandLine -match $relativeNextPathPattern) {
    if ($Port -ge $script:LauncherPortStart -and $Port -le $script:LauncherPortEnd) { return $true }
    if ($Port -ge $script:LauncherLegacyPortStart -and $Port -le $script:LauncherLegacyPortEnd) {
      return Test-SanmaoHealthEndpoint -Port $Port
    }
  }

  return $false
}

function Get-SanmaoOwnedServerProcesses {
  param([int[]]$Ports)

  if (-not $script:LauncherRoot) { throw 'Initialize-SanmaoLauncher must be called first.' }
  $processes = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)
  $seen = @{}
  $result = @()

  foreach ($port in @($Ports | Sort-Object -Unique)) {
    $pids = @(Get-SanmaoOwningPidsByPort -Port $port)
    $healthy = $null
    foreach ($pidValue in $pids) {
      if ($seen.ContainsKey([int]$pidValue)) { continue }
      $seen[[int]$pidValue] = $true

      $processItem = $processes | Where-Object { [int]$_.ProcessId -eq [int]$pidValue } | Select-Object -First 1
      if (-not $processItem) { continue }

      $commandLine = [string]$processItem.CommandLine
      $owned = Test-SanmaoOwnedCommandLine -Port $port -CommandLine $commandLine
      if (-not $owned) {
        $processName = [string]$processItem.Name
        if ($processName -match '^node(\.exe)?$') {
          if ($null -eq $healthy) { $healthy = Test-SanmaoHealthEndpoint -Port $port }
          $owned = $healthy
        }
      }

      if ($owned) {
        $result += [pscustomobject]@{
          ProcessId  = [int]$pidValue
          Name       = [string]$processItem.Name
          CommandLine = $commandLine
          Port       = $port
        }
      }
    }
  }

  return @($result)
}

function Stop-SanmaoOwnedProcess {
  param(
    [Parameter(Mandatory = $true)][object]$Process,
    [int]$GraceMs = 400
  )

  $pidValue = [int]$Process.ProcessId
  try { & taskkill.exe /PID $pidValue /T 2>$null | Out-Null } catch {}
  Start-Sleep -Milliseconds $GraceMs
  try {
    Get-Process -Id $pidValue -ErrorAction Stop | Out-Null
  } catch {
    return $true
  }
  try { & taskkill.exe /PID $pidValue /T /F 2>$null | Out-Null } catch {}
  return $true
}

function Wait-SanmaoPortsReleased {
  param(
    [int[]]$Ports,
    [int]$TimeoutMs = 10000
  )

  $deadline = (Get-Date).AddMilliseconds($TimeoutMs)
  do {
    $listening = @(Get-SanmaoListeningPorts)
    $remaining = @($Ports | Where-Object { $listening -contains [int]$_ })
    if ($remaining.Count -eq 0) { return $true }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $deadline)

  return $false
}

function Stop-SanmaoPortOwners {
  param([Parameter(Mandatory = $true)][int[]]$Ports)

  $pids = @()
  foreach ($port in @($Ports | Sort-Object -Unique)) {
    $pids += @(Get-SanmaoOwningPidsByPort -Port $port)
  }
  foreach ($pidValue in @($pids | Sort-Object -Unique | Where-Object { $_ -gt 0 })) {
    Write-SanmaoLauncherLog ("强制回收占用端口进程 PID $pidValue") 'WARN'
    try { & taskkill.exe /PID $pidValue /T /F 2>$null | Out-Null } catch {}
  }
}

function Clear-SanmaoOwnedServers {
  param([int[]]$Ports)

  $targets = @(Get-SanmaoOwnedServerProcesses -Ports $Ports)
  foreach ($target in $targets) {
    Write-SanmaoLauncherLog "清理旧服务 PID $($target.ProcessId) 端口 $($target.Port) 命令 $($target.CommandLine)" 'INFO'
    Stop-SanmaoOwnedProcess -Process $target | Out-Null
  }

  if ($targets.Count -gt 0) {
    $targetPorts = @($targets | Select-Object -ExpandProperty Port -Unique)
    return Wait-SanmaoPortsReleased -Ports $targetPorts -TimeoutMs 10000
  }
  return $true
}
