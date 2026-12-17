param(
  [Parameter(Mandatory = $true)][string]$Root,
  [Parameter(Mandatory = $true)][int]$TargetProcessId,
  [Parameter(Mandatory = $true)][int]$OriginPort
)

$ErrorActionPreference = 'SilentlyContinue'
. (Join-Path (Split-Path -Parent $PSCommandPath) 'free-relay-common.ps1')
. (Join-Path (Split-Path -Parent $PSCommandPath) 'launcher-common.ps1')

function Write-SanmaoFreeRelayWatchLog([string]$Message, [string]$Level = 'INFO') {
  try {
    $dataDir = Resolve-SanmaoDataDir -Root $Root
    $logPath = Join-Path $dataDir 'logs\launcher.log'
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $logPath) | Out-Null
    Add-Content -LiteralPath $logPath -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff')] [$Level] $Message" -Encoding UTF8
  } catch {}
}

$unhealthyChecks = 0
$startupDeadline = (Get-Date).AddSeconds(45)
$retryFailures = 0
$nextRetryAt = Get-Date
if (-not (Test-SanmaoFreeRelayTunnel -Root $Root)) {
  # FailureCount 0 schedules the initial attempt immediately; later failures
  # use bounded backoff in the same watch loop.
  $nextRetryAt = (Get-Date).AddSeconds((Get-SanmaoFreeRelayRetryDelaySeconds -FailureCount 0))
}
while ($true) {
  $target = Get-Process -Id $TargetProcessId -ErrorAction SilentlyContinue
  if (-not $target) {
    Stop-SanmaoFreeRelayTunnel -Root $Root
    break
  }

  $relayRunning = Test-SanmaoFreeRelayTunnel -Root $Root
  if (-not $relayRunning) {
    if (Test-SanmaoFreeRelayRetryDue -Now (Get-Date) -NextRetryAt $nextRetryAt) {
      Write-SanmaoFreeRelayWatchLog 'Media relay process exited; rebuilding the tunnel.' 'WARN'
      $newRelay = Start-SanmaoFreeRelayTunnel -Root $Root -OriginPort $OriginPort
      if ($newRelay) {
        $unhealthyChecks = 0
        $retryFailures = 0
        $nextRetryAt = Get-Date
        Write-SanmaoFreeRelayWatchLog "Media relay recovered: $($newRelay.PublicUrl)" 'INFO'
      } else {
        $unhealthyChecks = 0
        $retryFailures = [Math]::Min($retryFailures + 1, 5)
        $retryDelay = Get-SanmaoFreeRelayRetryDelaySeconds -FailureCount $retryFailures
        $nextRetryAt = (Get-Date).AddSeconds($retryDelay)
        Write-SanmaoFreeRelayWatchLog "Media relay recovery failed; retrying in $retryDelay seconds." 'WARN'
      }
    }
  } elseif ((Get-Date) -ge $startupDeadline -and -not (Test-SanmaoFreeRelayReachable -Root $Root)) {
    $unhealthyChecks += 1
    if ($unhealthyChecks -ge 3 -and (Test-SanmaoFreeRelayRetryDue -Now (Get-Date) -NextRetryAt $nextRetryAt)) {
      Write-SanmaoFreeRelayWatchLog 'Media relay public URL is unreachable; replacing the tunnel.' 'WARN'
      $newRelay = Start-SanmaoFreeRelayTunnel -Root $Root -OriginPort $OriginPort
      if ($newRelay) {
        $unhealthyChecks = 0
        $retryFailures = 0
        $nextRetryAt = Get-Date
        Write-SanmaoFreeRelayWatchLog "Media relay recovered: $($newRelay.PublicUrl)" 'INFO'
      } else {
        $unhealthyChecks = 0
        $retryFailures = if ($retryFailures -lt 1) { 1 } else { [Math]::Min($retryFailures + 1, 5) }
        $retryDelay = Get-SanmaoFreeRelayRetryDelaySeconds -FailureCount $retryFailures
        $nextRetryAt = (Get-Date).AddSeconds($retryDelay)
        Write-SanmaoFreeRelayWatchLog "Media relay recovery failed; retrying in $retryDelay seconds." 'WARN'
      }
    }
  } else {
    $unhealthyChecks = 0
    $retryFailures = 0
    $nextRetryAt = Get-Date
  }

  Start-Sleep -Seconds 10
}
