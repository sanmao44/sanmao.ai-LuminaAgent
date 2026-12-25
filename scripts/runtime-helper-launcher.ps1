param(
  [Parameter(Mandatory = $true)][ValidateSet('restart', 'switch-network-mode')][string]$Helper,
  [int]$Port = 0,
  [Parameter(Mandatory = $true)][string]$OperationId,
  [Parameter(Mandatory = $true)][string]$OperationToken,
  [ValidateSet('local', 'lan')][string]$TargetMode
)

$ErrorActionPreference = 'Stop'

try {
  $root = Split-Path -Parent $PSScriptRoot
  $helperPath = Join-Path $PSScriptRoot ($Helper + '.ps1')
  if (-not (Test-Path -LiteralPath $helperPath -PathType Leaf)) {
    throw "Runtime helper script not found: $helperPath"
  }

  $arguments = @(
    '-NoProfile',
    '-ExecutionPolicy', 'Bypass',
    '-File', ('"' + $helperPath + '"'),
    '-Port', [string]$Port,
    '-OperationId', $OperationId,
    '-OperationToken', $OperationToken
  )
  if ($PSBoundParameters.ContainsKey('TargetMode')) {
    $arguments += @('-TargetMode', $TargetMode)
  }

  Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -WorkingDirectory $root -WindowStyle Hidden | Out-Null
  exit 0
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}