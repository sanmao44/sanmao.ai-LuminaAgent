import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveLocalDataDir } from '../data-paths';

const execFileAsync = promisify(execFile);

/**
 * Registry values are not all stored in the same shape. App Paths normally
 * returns a full executable, uninstall entries usually return a directory,
 * and DisplayIcon often appends `,0` to a quoted executable path.
 */
export function normalizePhotoshopCandidate(value: string): string | null {
  let candidate = value.trim();
  if (!candidate) return null;

  const quoted = candidate.match(/^"([^"]*Photoshop\.exe)"(?:,\d+)?(?:\s.*)?$/iu);
  const command = candidate.match(/^(.*?Photoshop\.exe)(?:[,\s].*)?$/iu);
  if (quoted) candidate = quoted[1];
  else if (command) candidate = command[1];
  else candidate = candidate.replace(/^"|"$/gu, '').replace(/,\d+$/u, '').trim();

  if (/\\$|\/$/u.test(candidate)) candidate += 'Photoshop.exe';
  if (!/^(?:[a-z]:[\\/]|\\\\)/iu.test(candidate) || !/[\\/]Photoshop\.exe$/iu.test(candidate)) return null;
  return candidate.replaceAll('/', '\\');
}

export function parsePhotoshopCandidates(lines: Iterable<string>, fileExists: (path: string) => boolean = existsSync): string | null {
  const seen = new Set<string>();
  for (const line of lines) {
    const candidate = normalizePhotoshopCandidate(line);
    if (!candidate) continue;
    const key = candidate.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (fileExists(candidate)) return candidate;
  }
  return null;
}

const preferenceFile = () => path.join(resolveLocalDataDir(), 'ps2ae', 'photoshop-path.json');

/** Local machine setting; keep it outside the app settings that users back up between computers. */
export function getConfiguredPhotoshopExecutable(fileExists: (path: string) => boolean = existsSync): string | null {
  try {
    const stored: unknown = JSON.parse(readFileSync(preferenceFile(), 'utf8'));
    if (!stored || typeof stored !== 'object' || !('executable' in stored) || typeof stored.executable !== 'string') return null;
    return parsePhotoshopCandidates([stored.executable], fileExists);
  } catch { return null; }
}

export function rememberPhotoshopExecutable(value: string): string {
  const executable = normalizePhotoshopCandidate(value);
  if (!executable || !existsSync(executable)) throw new Error('请选择实际存在的 Photoshop.exe。');
  const file = preferenceFile();
  const directory = path.dirname(file);
  const temporary = path.join(directory, `.photoshop-path-${randomUUID()}.tmp`);
  mkdirSync(directory, { recursive: true });
  try {
    writeFileSync(temporary, JSON.stringify({ executable }), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    renameSync(temporary, file);
  } catch (error) {
    try { rmSync(temporary, { force: true }); } catch { /* Leave the prior setting intact. */ }
    throw error;
  }
  return executable;
}

/** Registry, installer metadata, standard Adobe folders, and shallow common app roots. */
export const PHOTOSHOP_DISCOVERY_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
function Emit([object]$value) {
  if ($null -eq $value) { return }
  $text = ([string]$value).Trim()
  if (-not $text) { return }
  $candidate = $null
  if ($text -match '^\s*"([^"]*Photoshop\.exe)"') {
    $candidate = $matches[1]
  } elseif ($text -match '^\s*(.+?Photoshop\.exe)(?:[\s,]|$)') {
    $candidate = $matches[1].Trim()
  } else {
    $directory = $text.Trim('"').TrimEnd('\', '/')
    if (Test-Path -LiteralPath $directory -PathType Container) { $candidate = Join-Path $directory 'Photoshop.exe' }
  }
  if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf) -and [IO.Path]::GetFileName($candidate) -ieq 'Photoshop.exe') {
    [Console]::WriteLine($candidate)
  }
}

# Portable or moved installations can leave an obsolete COM registration.
$running = Get-Process -Name Photoshop -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1
if ($running -and (Test-Path -LiteralPath $running.Path -PathType Leaf)) {
  Emit $running.Path
  exit 0
}
$appPaths = @(
  'Registry::HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\App Paths\Photoshop.exe',
  'Registry::HKEY_LOCAL_MACHINE\Software\Microsoft\Windows\CurrentVersion\App Paths\Photoshop.exe',
  'Registry::HKEY_LOCAL_MACHINE\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\Photoshop.exe'
)
foreach ($key in $appPaths) {
  $item = Get-ItemProperty -LiteralPath $key
  Emit $item.'(default)'
  Emit $item.Path
}

$uninstallRoots = @(
  'Registry::HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'Registry::HKEY_LOCAL_MACHINE\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'Registry::HKEY_LOCAL_MACHINE\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'
)
foreach ($root in $uninstallRoots) {
  Get-ChildItem -LiteralPath $root | ForEach-Object {
    $item = Get-ItemProperty -LiteralPath $_.PSPath
    if ([string]$item.DisplayName -match '(?i)Adobe Photoshop') {
      Emit $item.InstallLocation
      Emit $item.DisplayIcon
      Emit $item.UninstallString
    }
  }
}

$progIds = Get-ChildItem -LiteralPath 'Registry::HKEY_CLASSES_ROOT' -Name |
  Where-Object { $_ -match '^(?i)Photoshop\.Application(?:\.\d+){1,2}$' }
foreach ($progId in $progIds) {
  $progidKey = 'Registry::HKEY_CLASSES_ROOT\' + $progId
  $clsid = (Get-ItemProperty -LiteralPath ($progidKey + '\CLSID')).'(default)'
  if ($clsid) { Emit (Get-ItemProperty -LiteralPath ('Registry::HKEY_CLASSES_ROOT\CLSID\' + $clsid + '\LocalServer32')).'(default)' }
  Emit (Get-ItemProperty -LiteralPath ($progidKey + '\LocalServer32')).'(default)'
  Emit (Get-ItemProperty -LiteralPath ($progidKey + '\shell\open\command')).'(default)'
}

foreach ($base in @($env:ProgramFiles, (Get-Item Env:'ProgramFiles(x86)' -ErrorAction SilentlyContinue).Value)) {
  if (-not $base) { continue }
  $adobe = Join-Path $base 'Adobe'
  Get-ChildItem -LiteralPath $adobe -Directory | Where-Object { $_.Name -match '^(?i)Adobe Photoshop(?: .*)?$' } |
    ForEach-Object { Emit (Join-Path $_.FullName 'Photoshop.exe') }
}

# Bounded fallback for installations placed on another fixed drive or in common app folders.
$relativeRoots = @('', 'Adobe', 'Apps', 'Apps\Adobe', 'Applications', 'Applications\Adobe', 'Software', 'Software\Adobe', 'ruanjian', 'ruanjian\Adobe', '软件', '软件\Adobe', 'Tools', 'Tools\Adobe', 'Program Files', 'Program Files (x86)', 'Program Files\Adobe', 'Program Files (x86)\Adobe')
$visitedRoots = @{}
foreach ($drive in [IO.DriveInfo]::GetDrives()) {
  if ($drive.DriveType -ne [IO.DriveType]::Fixed) { continue }
  foreach ($relative in $relativeRoots) {
    $root = if ($relative) { Join-Path $drive.RootDirectory.FullName $relative } else { $drive.RootDirectory.FullName }
    $key = $root.ToLowerInvariant()
    if ($visitedRoots.ContainsKey($key) -or -not (Test-Path -LiteralPath $root -PathType Container)) { continue }
    $visitedRoots[$key] = $true
    Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -match '^(?i)(?:Adobe )?Photoshop(?: .*)?$' } |
      ForEach-Object { Emit (Join-Path $_.FullName 'Photoshop.exe') }
  }
}
exit 0
`;

const PHOTOSHOP_PICKER_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.FormBorderStyle = 'None'
$owner.Size = New-Object System.Drawing.Size(1,1)
$owner.StartPosition = 'CenterScreen'
$null = $owner.Show()
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = '定位 Photoshop.exe'
$dialog.Filter = 'Adobe Photoshop (Photoshop.exe)|Photoshop.exe'
$dialog.CheckFileExists = $true
$dialog.Multiselect = $false
$dialog.FileName = 'Photoshop.exe'
$adobe = Join-Path $env:ProgramFiles 'Adobe'
if (Test-Path -LiteralPath $adobe -PathType Container) { $dialog.InitialDirectory = $adobe }
try {
  if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::Out.Write($dialog.FileName)
  }
} finally {
  $dialog.Dispose()
  $owner.Close()
}
`;

export async function choosePhotoshopExecutable(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  const binary = `${process.env.SystemRoot || 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
  const result = await execFileAsync(binary, ['-NoProfile', '-NonInteractive', '-STA', '-Command', PHOTOSHOP_PICKER_SCRIPT], {
    encoding: 'utf8', windowsHide: true, timeout: 5 * 60_000, maxBuffer: 64 * 1024,
  });
  const selected = result.stdout.trim();
  if (!selected) return false;
  rememberPhotoshopExecutable(selected);
  return true;
}

type DiscoveryExec = (
  file: string,
  args: string[],
  options: { encoding: 'utf8'; windowsHide: boolean; timeout: number; maxBuffer: number }
) => Promise<{ stdout: string; stderr: string }>;

export async function discoverPhotoshopExecutable(options: {
  platform?: NodeJS.Platform;
  systemRoot?: string;
  execFileImpl?: DiscoveryExec;
  fileExists?: (path: string) => boolean;
} = {}): Promise<string | null> {
  if ((options.platform || process.platform) !== 'win32') return null;
  if (!options.execFileImpl) {
    const configured = getConfiguredPhotoshopExecutable(options.fileExists || existsSync);
    if (configured) return configured;
  }
  const binary = `${options.systemRoot || process.env.SystemRoot || 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
  const run = options.execFileImpl || ((file, args, execOptions) => execFileAsync(file, args, execOptions) as Promise<{ stdout: string; stderr: string }>);
  try {
    const result = await run(binary, ['-NoProfile', '-NonInteractive', '-Command', PHOTOSHOP_DISCOVERY_SCRIPT], {
      encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024,
    });
    return parsePhotoshopCandidates(result.stdout.split(/\r?\n/u), options.fileExists || (() => true));
  } catch {
    // COM may still work when registry discovery is unavailable, so discovery
    // failure is deliberately non-fatal and the bridge will try COM directly.
    return null;
  }
}
