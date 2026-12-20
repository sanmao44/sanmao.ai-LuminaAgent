param(
  [int]$Port = 0,
  [Parameter(Mandatory = $true)][string]$OperationId,
  [Parameter(Mandatory = $true)][string]$OperationToken,
  [Parameter(Mandatory = $true)][ValidateSet('local', 'lan')][string]$TargetMode
)

$ErrorActionPreference = 'Stop'
if ($Port -ge 3210 -and $Port -le 3220) { $Port = 3210 }
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'launcher-common.ps1')
$dataDir = Resolve-SanmaoDataDir -Root $root
$lockPath = Join-Path $dataDir 'update-staging\update.lock'
$statusPath = Join-Path $dataDir 'runtime-restart\status.json'
$drainPath = Join-Path $dataDir 'runtime-draining.json'
$script:claimed = $false

function Write-NetworkModeStatus([string]$State, [string]$Error = '') {
  try {
    $parent = Split-Path -Parent $statusPath
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
    $payload = [ordered]@{
      operationId = $OperationId
      state = $State
      targetMode = $TargetMode
      updatedAt = (Get-Date).ToUniversalTime().ToString('o')
    }
    if ($Error) { $payload.error = $Error }
    $temporary = "$statusPath.$OperationId.tmp"
    $json = $payload | ConvertTo-Json -Depth 5
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($temporary, $json, $utf8NoBom)
    Move-Item -LiteralPath $temporary -Destination $statusPath -Force
  } catch {}
}

function Assert-NetworkModeLock {
  if (-not (Test-Path -LiteralPath $lockPath)) { throw '切换任务锁不存在，操作已取消。' }
  $lock = Get-Content -LiteralPath $lockPath -Raw | ConvertFrom-Json
  if ([string]$lock.token -ne $OperationToken -or [string]$lock.operationId -ne $OperationId) { throw '切换任务锁校验失败，操作已取消。' }
}

function Claim-NetworkModeLock {
  Assert-NetworkModeLock
  $lock = Get-Content -LiteralPath $lockPath -Raw | ConvertFrom-Json
  $lock.pid = $PID
  $temporary = "$lockPath.$PID.tmp"
  $json = $lock | ConvertTo-Json -Depth 5
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($temporary, $json, $utf8NoBom)
  Move-Item -LiteralPath $temporary -Destination $lockPath -Force
  $script:claimed = $true
}

function Remove-OwnedNetworkModeMarkers {
  try {
    if (Test-Path -LiteralPath $lockPath) {
      $lock = Get-Content -LiteralPath $lockPath -Raw | ConvertFrom-Json
      if ([string]$lock.token -eq $OperationToken -and [string]$lock.operationId -eq $OperationId) {
        Remove-Item -LiteralPath $lockPath -Force -ErrorAction SilentlyContinue
      }
    }
  } catch {}
  try {
    if (Test-Path -LiteralPath $drainPath) {
      $drain = Get-Content -LiteralPath $drainPath -Raw | ConvertFrom-Json
      if ([string]$drain.operationId -eq $OperationId) {
        Remove-Item -LiteralPath $drainPath -Force -ErrorAction SilentlyContinue
      }
    }
  } catch {}
}

function Invoke-SanmaoModeScript([string]$Script, [string[]]$Arguments) {
  $argumentList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $Script + '"')) + $Arguments
  $process = Start-Process -FilePath 'powershell.exe' -ArgumentList $argumentList -WorkingDirectory $root -WindowStyle Hidden -PassThru
  $process.WaitForExit()
  return [int]$process.ExitCode
}

try {
  Claim-NetworkModeLock
  Write-NetworkModeStatus 'stopping'
  $startScript = Join-Path $PSScriptRoot 'start.ps1'
  $arguments = @('-Port', [string]$Port, '-NonInteractive', '-FreeRelay', '-OperationToken', $OperationToken)
  if ($TargetMode -eq 'lan') {
    if ([string]::IsNullOrWhiteSpace($env:SANMAO_ADMIN_PASSWORD) -or $env:SANMAO_ADMIN_PASSWORD.Trim().Length -lt 8) { throw '局域网管理员密码无效。' }
    $arguments += @('-Lan', '-PersistLanPassword')
  } else {
    $arguments += '-LocalMode'
  }
  if ((Invoke-SanmaoModeScript $startScript $arguments) -ne 0) {
    $failure = '服务切换失败，请查看启动日志。'
    Write-NetworkModeStatus 'rolling-back' $failure
    $previousMode = if ($TargetMode -eq 'lan') { 'local' } else { 'lan' }
    $rollbackArguments = @('-Port', [string]$Port, '-NonInteractive', '-FreeRelay', '-OperationToken', $OperationToken)
    if ($previousMode -eq 'lan') {
      $rollbackArguments += @('-Lan', '-PersistLanPassword')
    } else {
      $rollbackArguments += '-LocalMode'
    }
    if ((Invoke-SanmaoModeScript $startScript $rollbackArguments) -eq 0) {
      Write-NetworkModeStatus 'failed-rolled-back' $failure
      exit 1
    }
    throw '网络模式切换失败，且服务未能自动恢复。请查看启动日志。'
  }
  Write-NetworkModeStatus 'completed'
  exit 0
} catch {
  Write-NetworkModeStatus 'failed' $_.Exception.Message
  exit 1
} finally {
  if ($script:claimed) { Remove-OwnedNetworkModeMarkers }
}
