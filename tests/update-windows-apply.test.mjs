import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import test from 'node:test';

const updater = fileURLToPath(new URL('../scripts/apply-update-core.ps1', import.meta.url));

test('Windows updater preserves an enumerated but unaddressable program entry through rollback', {
  skip: process.platform !== 'win32',
}, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'sanmao-update-rollback-'));
  t.after(async () => rm(root, { recursive: true, force: true }));

  const target = join(root, 'program');
  const staging = join(root, 'staging');
  const scripts = join(target, 'scripts');
  const skippedName = '.next-agent-plan-progress-check-20261220-01 ';
  const skippedPath = join(target, skippedName);
  const sentinelPath = join(skippedPath, 'keep.txt');
  const archivePath = join(staging, 'update.zip');
  const logPath = join(staging, 'update.log');
  const previousStartScript = 'exit 0\n';

  await Promise.all([mkdir(target, { recursive: true }), mkdir(staging, { recursive: true })]);
  await Promise.all([mkdir(scripts), mkdir(skippedPath)]);
  await Promise.all([
    writeFile(join(target, 'package.json'), JSON.stringify({ version: '0.7.112' })),
    writeFile(join(scripts, 'update-required-files.json'), JSON.stringify({ format: 'sanmao-update-required-files', files: ['package.json'] })),
    writeFile(join(scripts, 'launcher-common.ps1'), 'function Test-SanmaoHealthEndpoint { return $true }\n'),
    writeFile(join(scripts, 'start.ps1'), previousStartScript),
    writeFile(sentinelPath, 'keep this directory untouched'),
    writeFile(archivePath, zipSync({
      'package.json': strToU8(JSON.stringify({ version: '0.7.114' })),
    })),
  ]);

  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    'function Expand-Archive {',
    '  param([string]$LiteralPath, [string]$DestinationPath, [switch]$Force)',
    '  [System.IO.Compression.ZipFile]::ExtractToDirectory($LiteralPath, $DestinationPath)',
    '}',
    'function Test-Path {',
    '  param([string]$Path, [string]$LiteralPath)',
    '  $candidate = if ($PSBoundParameters.ContainsKey(\'LiteralPath\')) { $LiteralPath } else { $Path }',
    '  if ($candidate -ceq $env:SANMAO_UPDATE_TEST_SKIP_PATH) { return $false }',
    String.raw`  if ($PSBoundParameters.ContainsKey('LiteralPath')) { return Microsoft.PowerShell.Management\Test-Path -LiteralPath $LiteralPath }`,
    String.raw`  return Microsoft.PowerShell.Management\Test-Path -Path $Path`,
    '}',
    'function Move-Item {',
    '  param([string]$LiteralPath, [string]$Destination, [switch]$Force)',
    '  if ($LiteralPath -ceq $env:SANMAO_UPDATE_TEST_SKIP_PATH) { throw \'The path disappeared between enumeration and move.\' }',
    String.raw`  Microsoft.PowerShell.Management\Move-Item -LiteralPath $LiteralPath -Destination $Destination -Force:$Force`,
    '}',
    '$failedAsExpected = $false',
    'try {',
    '  & $env:SANMAO_UPDATE_TEST_SCRIPT -ArchivePath $env:SANMAO_UPDATE_TEST_ARCHIVE -TargetPath $env:SANMAO_UPDATE_TEST_TARGET -ProcessId 2147483647 -Version 0.7.114 -LogPath $env:SANMAO_UPDATE_TEST_LOG',
    '} catch { $failedAsExpected = $true }',
    'if (-not $failedAsExpected) { throw \'The fixture package should fail after backup to exercise rollback.\' }',
    "Write-Output 'rollback-completed'",
  ].join('\n');

  const output = execFileSync('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64'),
  ], {
    encoding: 'utf8',
    timeout: 30_000,
    env: {
      ...process.env,
      SANMAO_UPDATE_TEST_SCRIPT: updater,
      SANMAO_UPDATE_TEST_ARCHIVE: archivePath,
      SANMAO_UPDATE_TEST_TARGET: target,
      SANMAO_UPDATE_TEST_LOG: logPath,
      SANMAO_UPDATE_TEST_SKIP_PATH: skippedPath,
    },
  });

  assert.equal(output.trim(), 'rollback-completed');
  assert.equal(await readFile(sentinelPath, 'utf8'), 'keep this directory untouched');
  assert.deepEqual(JSON.parse(await readFile(join(target, 'package.json'), 'utf8')), { version: '0.7.112' });
  assert.equal(await readFile(join(target, 'scripts', 'start.ps1'), 'utf8'), previousStartScript);
  assert.deepEqual(JSON.parse(await readFile(join(target, 'scripts', 'update-required-files.json'), 'utf8')), { format: 'sanmao-update-required-files', files: ['package.json'] });

  const log = await readFile(logPath, 'utf8');
  assert.match(log, /旧程序项已不可访问，保留原位并跳过备份/);
  assert.match(log, /旧版本服务已恢复/);
});
