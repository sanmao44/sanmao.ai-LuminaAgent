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

function Write-NetworkModeStatus([string]$State, [int]$ProgressPercent, [string]$ProgressMessage, [string]$Error = '') {
  try {
    $parent = Split-Path -Parent $statusPath
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
    $previous = $null
    try { $previous = Get-Content -LiteralPath $statusPath -Raw | ConvertFrom-Json } catch {}
    $startedAt = if ($previous -and [string]$previous.operationId -eq $OperationId -and $previous.startedAt) { [string]$previous.startedAt } else { (Get-Date).ToUniversalTime().ToString('o') }
    $payload = [ordered]@{
      operationId = $OperationId
      helperPid = $PID
      state = $State
      targetMode = $TargetMode
      startedAt = $startedAt
      updatedAt = (Get-Date).ToUniversalTime().ToString('o')
      progressPercent = [Math]::Max(0, [Math]::Min(100, $ProgressPercent))
      progressMessage = $ProgressMessage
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
  Write-NetworkModeStatus 'stopping' 8 '正在停止当前服务。'
  $startScript = Join-Path $PSScriptRoot 'start.ps1'
  $arguments = @('-Port', [string]$Port, '-NonInteractive', '-FreeRelay', '-SkipBuild', '-OperationToken', $OperationToken, '-RuntimeOperationId', $OperationId)
  if ($TargetMode -eq 'lan') {
    if ([string]::IsNullOrWhiteSpace($env:SANMAO_ADMIN_PASSWORD) -or $env:SANMAO_ADMIN_PASSWORD.Trim().Length -lt 8) { throw '局域网管理员密码无效。' }
    $arguments += @('-Lan', '-PersistLanPassword')
  } else {
    $arguments += '-LocalMode'
  }
  Write-NetworkModeStatus 'building' 14 '正在检查现有网页构建和运行环境。'
  if ((Invoke-SanmaoModeScript $startScript $arguments) -ne 0) {
    $failure = '服务切换失败，请查看启动日志。'
    Write-NetworkModeStatus 'rolling-back' 88 '切换没有完成，正在恢复原有网络模式。' $failure
    $previousMode = if ($TargetMode -eq 'lan') { 'local' } else { 'lan' }
    $rollbackArguments = @('-Port', [string]$Port, '-NonInteractive', '-FreeRelay', '-SkipBuild', '-OperationToken', $OperationToken, '-RuntimeOperationId', $OperationId)
    if ($previousMode -eq 'lan') {
      $rollbackArguments += @('-Lan', '-PersistLanPassword')
    } else {
      $rollbackArguments += '-LocalMode'
    }
    if ((Invoke-SanmaoModeScript $startScript $rollbackArguments) -eq 0) {
      Write-NetworkModeStatus 'failed-rolled-back' 100 '切换失败，服务已恢复原模式。' $failure
      exit 1
    }
    throw '网络模式切换失败，且服务未能自动恢复。请查看启动日志。'
  }
  Write-NetworkModeStatus 'completed' 100 '服务已启动，网络模式切换完成。'
  exit 0
} catch {
  Write-NetworkModeStatus 'failed' 100 '启动失败，可以查看错误后重新尝试。' $_.Exception.Message
  exit 1
} finally {
  if ($script:claimed) { Remove-OwnedNetworkModeMarkers }
}
