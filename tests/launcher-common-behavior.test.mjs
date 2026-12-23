import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const launcherCommon = fileURLToPath(new URL('../scripts/launcher-common.ps1', import.meta.url));

test('Windows launcher reads GBK and UTF-8 logs and observes live restart progress', {
  skip: process.platform !== 'win32',
}, async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-launcher-common-'));
  t.after(async () => rm(tempDir, { recursive: true, force: true }));

  const script = [
    "$ErrorActionPreference = 'Stop'",
    '. $env:SANMAO_LAUNCHER_COMMON',
    "$expected = '启动失败：已有更新或重启任务正在进行，请稍候再试。'",
    "$gbkPath = Join-Path $env:SANMAO_LAUNCHER_TEST_DIR 'gbk.log'",
    "[System.IO.File]::WriteAllBytes($gbkPath, [System.Text.Encoding]::GetEncoding(936).GetBytes($expected))",
    "$gbkText = Read-SanmaoLauncherTextFile -Path $gbkPath",
    "if ($gbkText -cne $expected) { throw 'GBK log decoding failed' }",
    "$failureReason = Get-SanmaoLauncherFailureReason $gbkText",
    "if ($failureReason -cne '已有更新或重启任务正在进行，请稍候再试。') { throw 'Startup failure reason parsing failed' }",
    "$utf8Path = Join-Path $env:SANMAO_LAUNCHER_TEST_DIR 'utf8.log'",
    "[System.IO.File]::WriteAllText($utf8Path, $expected, (New-Object System.Text.UTF8Encoding($true)))",
    "$utf8Text = Read-SanmaoLauncherTextFile -Path $utf8Path",
    "if ($utf8Text -cne $expected) { throw 'UTF-8 log decoding failed' }",
    "$utf8NoBomPath = Join-Path $env:SANMAO_LAUNCHER_TEST_DIR 'utf8-no-bom.log'",
    "[System.IO.File]::WriteAllText($utf8NoBomPath, $expected, (New-Object System.Text.UTF8Encoding($false)))",
    "$utf8NoBomText = Read-SanmaoLauncherTextFile -Path $utf8NoBomPath",
    "if ($utf8NoBomText -cne $expected) { throw 'UTF-8 without BOM log decoding failed' }",
    "$lockPath = Join-Path $env:SANMAO_LAUNCHER_TEST_DIR 'update.lock'",
    "$statusPath = Join-Path $env:SANMAO_LAUNCHER_TEST_DIR 'status.json'",
    "$operationId = [guid]::NewGuid().ToString()",
    "$lock = [ordered]@{ kind = 'restart'; operationId = $operationId; pid = $PID }",
    "$status = [ordered]@{ operationId = $operationId; state = 'building'; targetMode = 'lan'; progressPercent = 61; progressMessage = '正在编译生产版本。' }",
    "$utf8NoBom = New-Object System.Text.UTF8Encoding($false)",
    "[System.IO.File]::WriteAllText($lockPath, ($lock | ConvertTo-Json -Compress), $utf8NoBom)",
    "[System.IO.File]::WriteAllText($statusPath, ($status | ConvertTo-Json -Compress), $utf8NoBom)",
    "$snapshot = Get-SanmaoRuntimeOperationSnapshot -LockPath $lockPath -RestartStatusPath $statusPath",
    "if (-not $snapshot.Active -or $snapshot.State -ne 'building' -or $snapshot.TargetMode -ne 'lan' -or $snapshot.ProgressPercent -ne 61) { throw 'Restart progress snapshot failed' }",
    "Write-Output 'verified'",
  ].join('\n');

  const output = execFileSync('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64'),
  ], {
    encoding: 'utf8',
    timeout: 15_000,
    env: {
      ...process.env,
      SANMAO_LAUNCHER_COMMON: launcherCommon,
      SANMAO_LAUNCHER_TEST_DIR: tempDir,
    },
  });
  assert.equal(output.trim(), 'verified');
});