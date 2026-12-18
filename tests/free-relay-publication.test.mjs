import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const relayHelper = fileURLToPath(new URL('../scripts/free-relay-common.ps1', import.meta.url));

test('Windows relay retry delay backs off and caps after repeated provisioning failures', {
  skip: process.platform !== 'win32',
}, () => {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '. $env:SANMAO_RELAY_TEST_HELPER',
    '0..7 | ForEach-Object { Get-SanmaoFreeRelayRetryDelaySeconds -FailureCount $_ }',
  ].join('\n');
  const output = execFileSync('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64'),
  ], {
    encoding: 'utf8',
    timeout: 15_000,
    env: { ...process.env, SANMAO_RELAY_TEST_HELPER: relayHelper },
  });
  assert.deepEqual(output.trim().split(/\s+/), ['0', '30', '60', '120', '240', '300', '300', '300']);
});

test('macOS and Linux relay policy only starts a tunnel when neither shared nor custom relay exists', {
  skip: process.platform === 'win32',
}, () => {
  const helper = fileURLToPath(new URL('../scripts/free-relay-common.sh', import.meta.url));
  const script = [
    '. "$SANMAO_RELAY_TEST_HELPER"',
    'free_relay_should_start 1 "" 0 && echo default-standby',
    'free_relay_should_start 1 "" 1 || echo shared-preferred',
    'free_relay_should_start 1 "https://custom.example" 0 || echo custom-preserved',
    'free_relay_should_start 0 "" 0 || echo not-required',
  ].join('\n');
  const output = execFileSync('/bin/sh', ['-c', script], {
    encoding: 'utf8',
    timeout: 15_000,
    env: { ...process.env, SANMAO_RELAY_TEST_HELPER: helper },
  });
  assert.deepEqual(output.trim().split(/\s+/), ['default-standby', 'shared-preferred', 'custom-preserved', 'not-required']);
});

test('macOS and Linux launchers generate a private token while preserving an explicit token', {
  skip: process.platform === 'win32',
}, () => {
  const helper = fileURLToPath(new URL('../scripts/free-relay-common.sh', import.meta.url));
  const script = [
    '. "$SANMAO_RELAY_TEST_HELPER"',
    'unset SANMAO_MEDIA_RELAY_UPLOAD_TOKEN',
    'free_relay_ensure_upload_token',
    'first=$SANMAO_MEDIA_RELAY_UPLOAD_TOKEN',
    'test "$(printf %s "$first" | wc -c | tr -d " ")" -eq 64',
    'case "$first" in *[!0-9a-f]*) exit 2 ;; esac',
    'free_relay_ensure_upload_token',
    'test "$SANMAO_MEDIA_RELAY_UPLOAD_TOKEN" = "$first"',
    'SANMAO_MEDIA_RELAY_UPLOAD_TOKEN=caller-provided',
    'free_relay_ensure_upload_token',
    'test "$SANMAO_MEDIA_RELAY_UPLOAD_TOKEN" = caller-provided',
    'printf "PASS\\n"',
  ].join('\n');
  const output = execFileSync('/bin/sh', ['-c', script], {
    encoding: 'utf8',
    timeout: 15_000,
    env: { ...process.env, SANMAO_RELAY_TEST_HELPER: helper, SANMAO_MEDIA_RELAY_UPLOAD_TOKEN: '' },
  });
  assert.match(output, /PASS/);
});

test('macOS and Linux relay retry delay backs off and caps after repeated provisioning failures', {  skip: process.platform === 'win32',
}, () => {
  const helper = fileURLToPath(new URL('../scripts/free-relay-common.sh', import.meta.url));
  const script = '. "$SANMAO_RELAY_TEST_HELPER"; for count in 1 2 3 4 5 6 7; do free_relay_retry_delay "$count"; echo; done';
  const output = execFileSync('/bin/sh', ['-c', script], {
    encoding: 'utf8',
    timeout: 15_000,
    env: { ...process.env, SANMAO_RELAY_TEST_HELPER: helper },
  });
  assert.deepEqual(output.trim().split(/\s+/), ['30', '60', '120', '240', '300', '300', '300']);
});

test('Windows relay retry gate waits until the scheduled retry time', {
  skip: process.platform !== 'win32',
}, () => {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '. $env:SANMAO_RELAY_TEST_HELPER',
    "$now = [datetime]'2026-01-01 00:00:00'",
    'Test-SanmaoFreeRelayRetryDue -Now $now -NextRetryAt $now.AddSeconds(30)',
    'Test-SanmaoFreeRelayRetryDue -Now $now.AddSeconds(30) -NextRetryAt $now.AddSeconds(30)',
  ].join('\n');
  const output = execFileSync('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64'),
  ], {
    encoding: 'utf8',
    timeout: 15_000,
    env: { ...process.env, SANMAO_RELAY_TEST_HELPER: relayHelper },
  });
  assert.deepEqual(output.trim().split(/\s+/), ['False', 'True']);
});

test('macOS and Linux relay retry gate waits until the scheduled retry time', {
  skip: process.platform === 'win32',
}, () => {
  const helper = fileURLToPath(new URL('../scripts/free-relay-common.sh', import.meta.url));
  const script = [
    '. "$SANMAO_RELAY_TEST_HELPER"',
    'free_relay_retry_due 100 130 || echo waiting',
    'free_relay_retry_due 130 130 && echo due',
  ].join('\n');
  const output = execFileSync('/bin/sh', ['-c', script], {
    encoding: 'utf8',
    timeout: 15_000,
    env: { ...process.env, SANMAO_RELAY_TEST_HELPER: helper },
  });
  assert.deepEqual(output.trim().split(/\s+/), ['waiting', 'due']);
});

test('Windows launcher generates a private token while preserving an explicit token', {
  skip: process.platform !== 'win32',
}, () => {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '. $env:SANMAO_RELAY_TEST_HELPER',
    'Remove-Item Env:SANMAO_MEDIA_RELAY_UPLOAD_TOKEN -ErrorAction SilentlyContinue',
    '$null = Initialize-SanmaoFreeRelayUploadToken',
    '$first = $env:SANMAO_MEDIA_RELAY_UPLOAD_TOKEN',
    "if ($first -notmatch '^[0-9a-f]{64}$') { throw 'Generated token format is invalid' }",
    '$null = Initialize-SanmaoFreeRelayUploadToken',
    "if ($env:SANMAO_MEDIA_RELAY_UPLOAD_TOKEN -cne $first) { throw 'Generated token changed during this launch' }",
    "$env:SANMAO_MEDIA_RELAY_UPLOAD_TOKEN = 'caller-provided'",
    '$null = Initialize-SanmaoFreeRelayUploadToken',
    "if ($env:SANMAO_MEDIA_RELAY_UPLOAD_TOKEN -cne 'caller-provided') { throw 'Configured token was replaced' }",
    "Write-Output 'PASS'",
  ].join('\n');
  const output = execFileSync('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64'),
  ], {
    encoding: 'utf8',
    timeout: 15_000,
    env: { ...process.env, SANMAO_RELAY_TEST_HELPER: relayHelper },
  });
  assert.match(output, /PASS/);
});

test('Windows launcher clears a stale quick-tunnel URL and prefers the configured shared relay', {
  skip: process.platform !== 'win32',
}, () => {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '. $env:SANMAO_RELAY_TEST_HELPER',
    "$env:SANMAO_MEDIA_RELAY_URL = 'https://old.trycloudflare.com'",
    '$null = Clear-SanmaoStaleQuickTunnelUrl',
    "if ($env:SANMAO_MEDIA_RELAY_URL) { throw 'stale quick-tunnel URL was retained' }",
    '$explicit = -not [string]::IsNullOrWhiteSpace([string]$env:SANMAO_MEDIA_RELAY_URL)',
    '$requested = Test-SanmaoFreeRelayRequested -MediaRelayRequired $true -SharedMediaRelayConfigured $true -ExplicitMediaRelayConfigured $explicit',
    "if ($requested) { throw 'temporary tunnel should stay off while the shared relay is configured' }",
    "Write-Output 'PASS'",
  ].join('\n');
  const output = execFileSync('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64'),
  ], {
    encoding: 'utf8',
    timeout: 15_000,
    env: { ...process.env, SANMAO_RELAY_TEST_HELPER: relayHelper },
  });
  assert.match(output, /PASS/);
});

test('Windows relay policy starts a temporary tunnel only without a shared or explicit relay', {
  skip: process.platform !== 'win32',
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-relay-preference-'));
  const script = `
$ErrorActionPreference = 'Stop'
. $env:SANMAO_RELAY_TEST_HELPER
$root = $env:SANMAO_RELAY_TEST_ROOT
$env:SANMAO_DATA_DIR = Join-Path $root 'data'
$cases = @(
  @{ Name = 'required relay without prior opt-in'; Required = $true; Shared = $false; Explicit = $false; Expected = $true },
  @{ Name = 'shared relay configured'; Required = $true; Shared = $true; Explicit = $false; Expected = $false },
  @{ Name = 'explicit relay configured'; Required = $true; Shared = $true; Explicit = $true; Expected = $false },
  @{ Name = 'relay not required'; Required = $false; Shared = $false; Explicit = $false; Expected = $false }
)
foreach ($case in $cases) {
  $parameters = @{
    MediaRelayRequired = $case.Required
    SharedMediaRelayConfigured = $case.Shared
    ExplicitMediaRelayConfigured = $case.Explicit
  }
  $actual = Test-SanmaoFreeRelayRequested @parameters
  if ($actual -ne $case.Expected) { throw "Unexpected relay decision for $($case.Name): $actual" }
}
Write-Output 'PASS'
`;
  try {
    const output = execFileSync('powershell.exe', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ], {
      encoding: 'utf8',
      timeout: 15_000,
      env: {
        ...process.env,
        SANMAO_RELAY_TEST_HELPER: relayHelper,
        SANMAO_RELAY_TEST_ROOT: root,
      },
    });
    assert.match(output, /PASS/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test('Windows launcher publishes a quick tunnel only after the health probe passes', {
  skip: process.platform !== 'win32',
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-relay-publish-'));
  const script = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$env:SANMAO_DATA_DIR = Join-Path $env:SANMAO_RELAY_TEST_ROOT 'data'
. $env:SANMAO_RELAY_TEST_HELPER
function Get-SanmaoCloudflaredExecutable { param([string]$Root) return 'cloudflared.exe' }
function Get-Process { [CmdletBinding()] param([int]$Id) return $null }
function Start-Process {
  [CmdletBinding()]
  param([string]$FilePath, [string[]]$ArgumentList, [string]$WorkingDirectory, [string]$WindowStyle, [string]$RedirectStandardOutput, [string]$RedirectStandardError, [switch]$PassThru)
  Set-Content -LiteralPath $RedirectStandardOutput -Value '' -Encoding ASCII
  Set-Content -LiteralPath $RedirectStandardError -Value 'https://relay-candidate.trycloudflare.com' -Encoding ASCII
  return [pscustomobject]@{ Id = 765432; HasExited = $false }
}
$script:probeCount = 0
function Start-Sleep { param([int]$Milliseconds, [int]$Seconds) }
function Test-SanmaoFreeRelayReachable {
  [CmdletBinding()]
  param([string]$Root, [string]$PublicUrl = '')
  $published = Join-Path (Join-Path $env:SANMAO_DATA_DIR 'free-relay') 'public-url.txt'
  if (Test-Path -LiteralPath $published) { throw 'unhealthy tunnel was published before probing' }
  if ($PublicUrl -ne 'https://relay-candidate.trycloudflare.com') { throw 'health probe did not receive the candidate URL' }
  $script:probeCount++
  return $script:probeCount -ge 45
}
$result = Start-SanmaoFreeRelayTunnel -Root $env:SANMAO_RELAY_TEST_ROOT -OriginPort 3210
$published = Join-Path (Join-Path $env:SANMAO_DATA_DIR 'free-relay') 'public-url.txt'
if ($script:probeCount -ne 45) { throw 'expected the tunnel to remain alive until a delayed health probe succeeds' }
if ($result.PublicUrl -ne 'https://relay-candidate.trycloudflare.com') { throw 'unexpected returned tunnel URL' }
if ((Get-Content -LiteralPath $published -Raw).Trim() -ne $result.PublicUrl) { throw 'healthy tunnel URL was not published' }
Write-Output 'PASS'
`;
  try {
    const output = execFileSync('powershell.exe', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ], {
      encoding: 'utf8',
      timeout: 15_000,
      env: {
        ...process.env,
        SANMAO_RELAY_TEST_HELPER: relayHelper,
        SANMAO_RELAY_TEST_ROOT: root,
      },
    });
    assert.match(output, /PASS/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('macOS and Linux launchers publish a quick tunnel only after the health probe passes', {
  skip: process.platform === 'win32',
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-relay-publish-'));
  const script = `
set -eu
DATA_ROOT="$SANMAO_RELAY_TEST_ROOT/data"
sanmao_data_dir() { printf '%s' "$DATA_ROOT"; }
. "$SANMAO_RELAY_TEST_HELPER"
free_relay_stop() { rm -f "$DATA_ROOT/free-relay/cloudflared.pid" "$DATA_ROOT/free-relay/public-url.txt"; }
free_relay_download() { printf 'cloudflared'; }
cloudflared() { printf '%s\\n' 'https://relay-candidate.trycloudflare.com'; exec sleep 30; }
free_relay_pid_is_cloudflared() { kill -0 "$1" 2>/dev/null; }
sleep() { :; }
date() { printf '%s' '100'; }
PROBE_COUNT=0
free_relay_probe() {
  candidate=$2
  if [ -f "$DATA_ROOT/free-relay/public-url.txt" ]; then
    printf '%s\\n' 'unhealthy tunnel was published before probing' >&2
    return 1
  fi
  [ "$candidate" = 'https://relay-candidate.trycloudflare.com' ] || return 1
  PROBE_COUNT=$((PROBE_COUNT + 1))
  [ "$PROBE_COUNT" -ge 45 ]
}
mkdir -p "$SANMAO_RELAY_TEST_ROOT"
free_relay_start "$SANMAO_RELAY_TEST_ROOT" 3210 > "$SANMAO_RELAY_TEST_ROOT/result.txt"
test "$PROBE_COUNT" -eq 45
test "$(cat "$DATA_ROOT/free-relay/public-url.txt")" = 'https://relay-candidate.trycloudflare.com'
test "$(cat "$SANMAO_RELAY_TEST_ROOT/result.txt")" = 'https://relay-candidate.trycloudflare.com'
kill "$CLOUDFLARED_PID" 2>/dev/null || true
wait "$CLOUDFLARED_PID" 2>/dev/null || true
printf '%s\\n' PASS
`;
  try {
    const output = execFileSync('/bin/sh', ['-c', script], {
      encoding: 'utf8',
      timeout: 15_000,
      env: {
        ...process.env,
        SANMAO_RELAY_TEST_HELPER: fileURLToPath(new URL('../scripts/free-relay-common.sh', import.meta.url)),
        SANMAO_RELAY_TEST_ROOT: root,
      },
    });
    assert.match(output, /PASS/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
