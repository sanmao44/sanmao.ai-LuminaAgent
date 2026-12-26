param(
  [int]$Port = 0,
  [Parameter(Mandatory = $true)][string]$OperationId,
  [Parameter(Mandatory = $true)][string]$OperationToken
)

$ErrorActionPreference = 'Stop'
# Normalize the former automatic allocation range during direct or legacy
# restart handoffs. Custom ports outside that range remain supported.
if ($Port -ge 3210 -and $Port -le 3220) { $Port = 3210 }
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'launcher-common.ps1')
$dataDir = Resolve-SanmaoDataDir -Root $root
$lockPath = Join-Path $dataDir 'update-staging\update.lock'
$statusPath = Join-Path $dataDir 'runtime-restart\status.json'
$drainPath = Join-Path $dataDir 'runtime-draining.json'
$backupDir = Join-Path $dataDir ('runtime-restart\previous-' + ($OperationId -replace '[^0-9A-Za-z_-]', '_'))
$stagingDir = Join-Path $root ('.next-runtime-restart-' + ($OperationId -replace '[^0-9A-Za-z_-]', '_'))
$script:restartStartedAt = (Get-Date).ToUniversalTime().ToString('o')
$script:claimed = $false
$script:oldServiceStopped = $false
$script:buildSwitched = $false
try {
  $previousStatus = Get-Content -LiteralPath $statusPath -Raw -ErrorAction Stop | ConvertFrom-Json
  if ([string]$previousStatus.operationId -eq $OperationId -and $previousStatus.startedAt) {
    $script:restartStartedAt = [string]$previousStatus.startedAt
  }
} catch {}

function Write-RestartStatus([string]$State, [string]$Error = '', [bool]$RolledBack = $false, [int]$ProgressPercent = -1, [string]$ProgressMessage = '') {
  try {
    $parent = Split-Path -Parent $statusPath
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
    $payload = [ordered]@{
      operationId = $OperationId
      helperPid = $PID
      state = $State
      startedAt = $script:restartStartedAt
      updatedAt = (Get-Date).ToUniversalTime().ToString('o')
      rolledBack = $RolledBack
    }
    if ($Error) { $payload.error = $Error }
    if ($ProgressPercent -ge 0) { $payload.progressPercent = [Math]::Max(0, [Math]::Min(100, $ProgressPercent)) }
    if ($ProgressMessage) { $payload.progressMessage = $ProgressMessage }
    $temporary = "$statusPath.$OperationId.tmp"
    # Windows PowerShell's UTF8 encoding includes a BOM. Node's JSON.parse does
    # not accept that marker, so write the handoff status as BOM-free UTF-8.
    $json = $payload | ConvertTo-Json -Depth 5
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($temporary, $json, $utf8NoBom)
    Move-Item -LiteralPath $temporary -Destination $statusPath -Force
  } catch {}
}

function Assert-RestartLock {
  if (-not (Test-Path -LiteralPath $lockPath)) { throw '重启任务锁不存在，操作已取消' }
  $lock = Get-Content -LiteralPath $lockPath -Raw | ConvertFrom-Json
  if ([string]$lock.token -ne $OperationToken -or [string]$lock.operationId -ne $OperationId) { throw '重启任务锁校验失败，操作已取消' }
}

function Claim-RestartLock {
  Assert-RestartLock
  $lock = Get-Content -LiteralPath $lockPath -Raw | ConvertFrom-Json
  $lock.pid = $PID
  $temporary = "$lockPath.$PID.tmp"
  $lock | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $temporary -Encoding UTF8
  Move-Item -LiteralPath $temporary -Destination $lockPath -Force
  $script:claimed = $true
}

function Remove-OwnedMarkers {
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

function Invoke-SanmaoScript([string]$Script, [string[]]$Arguments) {
  # 丢弃子进程的 stdout，只返回退出码，否则 Write-Host 输出会污染返回值，
  # 导致 restart 误判“旧服务未能安全停止”（停止其实已成功）。
  # 用 Start-Process 独立句柄启动，避免子进程派生的常驻看门狗（free-relay-watch / node）
  # 继承重定向句柄导致重定向永远等不到 EOF 而卡死。WaitForExit 只等待子进程自身退出码，
  # 不受孙进程持有句柄影响。
  # 重要：不能用 -RedirectStandardOutput/-RedirectStandardError，否则这里的 ExitCode 会被
  # Start-Process 错误地返回 0（子进程真实退出码为 4 时），导致 restart 把失败当成成功。
  $argumentList = @('-NoProfile','-ExecutionPolicy','Bypass','-File',$Script) + $Arguments
  $proc = Start-Process -FilePath 'powershell.exe' -ArgumentList $argumentList -WorkingDirectory $root -WindowStyle Hidden -PassThru
  $proc.WaitForExit()
  return [int]$proc.ExitCode
}

try {
  Claim-RestartLock
  $buildDir = Join-Path $root '.next'
  $startScript = Join-Path $PSScriptRoot 'start.ps1'
  $buildArguments = @('-Port', [string]$Port, '-NonInteractive', '-FreeRelay', '-ForceBuild', '-BuildOnly', '-OperationToken', $OperationToken, '-RuntimeOperationId', $OperationId)
  Write-RestartStatus 'building' '' $false 0 '正在准备新版本构建，当前服务仍可使用。'
  if ((Invoke-SanmaoScript $startScript $buildArguments) -ne 0) { throw '新版本构建失败，旧服务仍在运行' }
  if (-not (Test-Path -LiteralPath (Join-Path $stagingDir 'BUILD_ID') -PathType Leaf)) { throw '新版本构建产物不完整，旧服务仍在运行' }
  Assert-RestartLock

  $stopScript = Join-Path $PSScriptRoot 'stop.ps1'
  $stopArguments = @('-Port', [string]$Port, '-OperationToken', $OperationToken)
  $stopOk = $false
  for ($attempt = 1; $attempt -le 3; $attempt++) {
    Write-RestartStatus 'stopping' '' $false 90 ("新版本已构建，正在停止旧服务（第 {0}/3 次尝试）…" -f $attempt)
    if ((Invoke-SanmaoScript $stopScript $stopArguments) -eq 0) { $stopOk = $true; break }
    if ($attempt -lt 3) {
      Write-RestartStatus 'stopping' '' $false 92 '旧服务仍在退出，正在等待后重试…'
      Start-Sleep -Seconds 3
    }
  }
  if (-not $stopOk) { throw '旧服务未能安全停止；当前构建尚未切换' }
  $script:oldServiceStopped = $true

  if (Test-Path -LiteralPath $backupDir) { Remove-Item -LiteralPath $backupDir -Recurse -Force }
  if (Test-Path -LiteralPath $buildDir) {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backupDir) | Out-Null
    Move-Item -LiteralPath $buildDir -Destination $backupDir
  }
  Move-Item -LiteralPath $stagingDir -Destination $buildDir
  $script:buildSwitched = $true

  Write-RestartStatus 'starting' '' $false 93 '新构建已切换，正在启动服务并执行健康检查。'
  $startArguments = @('-Port', [string]$Port, '-NonInteractive', '-FreeRelay', '-SkipBuild', '-OperationToken', $OperationToken, '-RuntimeOperationId', $OperationId)
  if ((Invoke-SanmaoScript $startScript $startArguments) -ne 0) { throw '新版本启动失败' }

  if (Test-Path -LiteralPath $backupDir) { Remove-Item -LiteralPath $backupDir -Recurse -Force }
  Remove-Item -LiteralPath $drainPath -Force -ErrorAction SilentlyContinue
  Write-RestartStatus 'completed' '' $false 100 '服务已就绪，正在载入最新页面。'
  exit 0
} catch {
  $message = $_.Exception.Message
  Write-RestartStatus 'failed' $message $false -1 '新服务启动失败，请查看错误信息或启动器日志。'
  $buildDir = Join-Path $root '.next'
  $rollbackSucceeded = $false
  try { if (Test-Path -LiteralPath $stagingDir) { Remove-Item -LiteralPath $stagingDir -Recurse -Force -ErrorAction SilentlyContinue } } catch {}
  if (Test-Path -LiteralPath $backupDir) {
    try {
      if (Test-Path -LiteralPath $buildDir) { Remove-Item -LiteralPath $buildDir -Recurse -Force }
      Move-Item -LiteralPath $backupDir -Destination $buildDir
      Write-RestartStatus 'rolling-back' $message $true -1 '正在恢复上一个可用构建并重新启动服务…'
      $startScript = Join-Path $PSScriptRoot 'start.ps1'
      $rollbackArguments = @('-Port', [string]$Port, '-NonInteractive', '-FreeRelay', '-SkipBuild', '-OperationToken', $OperationToken, '-RuntimeOperationId', $OperationId)
      $rollbackSucceeded = (Invoke-SanmaoScript $startScript $rollbackArguments) -eq 0
    } catch {}
  }
  if (-not $rollbackSucceeded -and $script:oldServiceStopped -and -not $script:buildSwitched -and (Test-Path -LiteralPath (Join-Path $buildDir 'BUILD_ID') -PathType Leaf)) {
    try {
      Write-RestartStatus 'rolling-back' $message $true -1 '新构建未切换，正在重新启动原有版本…'
      $startScript = Join-Path $PSScriptRoot 'start.ps1'
      $rollbackArguments = @('-Port', [string]$Port, '-NonInteractive', '-FreeRelay', '-SkipBuild', '-OperationToken', $OperationToken, '-RuntimeOperationId', $OperationId)
      $rollbackSucceeded = (Invoke-SanmaoScript $startScript $rollbackArguments) -eq 0
    } catch {}
  }
  if ($rollbackSucceeded) { Write-RestartStatus 'failed-rolled-back' $message $true -1 '已恢复旧服务，可以继续使用。' }
  elseif (-not $script:oldServiceStopped) { Write-RestartStatus 'failed' $message $false -1 '新构建未切换，原有构建已保留。' }
  else { Write-RestartStatus 'failed' $message $false -1 '旧服务恢复失败，请使用桌面启动器处理。' }
  exit 1
} finally {
  try { if (Test-Path -LiteralPath $stagingDir) { Remove-Item -LiteralPath $stagingDir -Recurse -Force -ErrorAction SilentlyContinue } } catch {}
  if ($script:claimed) { Remove-OwnedMarkers }
}
