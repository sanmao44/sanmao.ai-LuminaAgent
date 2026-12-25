param(
  [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$iconRoot = Join-Path $root 'assets\launcher-icons'
$launchPrefix = -join ([char[]](0x542f, 0x52a8))
$lanMode = -join ([char[]](0x5c40, 0x57df, 0x7f51, 0x5171, 0x4eab))
$localShortcut = "$launchPrefix SANMAO.AI - Windows.lnk"
$obsoleteLanShortcut = Join-Path $root "$launchPrefix SANMAO.AI - $lanMode.lnk"
$launcherPath = Join-Path $PSScriptRoot 'desktop-launcher.ps1'
$powerShellPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$iconPath = Join-Path $iconRoot 'sanmao-windows-blue.ico'

try {
  foreach ($requiredPath in @($launcherPath, $powerShellPath, $iconPath)) {
    if (-not (Test-Path -LiteralPath $requiredPath -PathType Leaf)) { throw "Required launcher file not found: $requiredPath" }
  }

  $shortcutPath = Join-Path $root $localShortcut
  $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcutPath)
  $quotedLauncherPath = [string]([char]34) + $launcherPath + [char]34
  $shortcut.TargetPath = $powerShellPath
  $shortcut.Arguments = '-NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File ' + $quotedLauncherPath
  $shortcut.WorkingDirectory = $root
  $shortcut.IconLocation = "$iconPath,0"
  $shortcut.Description = 'SANMAO.AI desktop launcher'
  $shortcut.Save()

  if (Test-Path -LiteralPath $obsoleteLanShortcut -PathType Leaf) {
    [System.IO.File]::Delete($obsoleteLanShortcut)
  }

  if (-not $Quiet) {
    Write-Host 'SANMAO.AI desktop launcher shortcut created.' -ForegroundColor Green
  }
  exit 0
} catch {
  if (-not $Quiet) {
    Write-Host "Desktop launcher shortcut creation failed: $($_.Exception.Message)" -ForegroundColor Yellow
  }
  exit 1
}
