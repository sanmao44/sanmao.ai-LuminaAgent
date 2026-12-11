import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const shell = ['/bin/sh', '/usr/bin/sh'].find((candidate) => existsSync(candidate));
const supportedPosixHost = process.platform !== 'win32' && Boolean(shell);
const bootstrap = path.resolve('scripts/ensure-node-runtime.sh');

function executable(file, version) {
  writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' '${version}'\n`);
  chmodSync(file, 0o755);
}

test('POSIX runtime bootstrap accepts stable releases and rejects prereleases before sandbox startup', {
  skip: supportedPosixHost ? false : 'Requires a POSIX shell to exercise the runtime launcher',
}, async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sanmao-node-bootstrap-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const platform = process.platform === 'darwin'
    ? (process.arch === 'arm64' ? 'darwin-arm64' : 'darwin-x64')
    : (process.arch === 'arm64' ? 'linux-arm64' : 'linux-x64');

  for (const scenario of [
    { name: 'stable host runtime', version: 'v26.13.0', expected: 'system' },
    { name: 'prerelease host runtime', version: 'v26.13.0-nightly.2026-12-10', expected: 'bundled' },
    { name: 'malformed host runtime', version: 'v26.13', expected: 'bundled' },
  ]) {
    await t.test(scenario.name, () => {
      const caseRoot = path.join(root, scenario.name.replaceAll(' ', '-'));
      const systemBin = path.join(caseRoot, 'system-bin');
      const dataDir = path.join(caseRoot, 'data');
      const bundledBin = path.join(dataDir, 'runtime', `node-v26.15.0-${platform}`, 'bin');
      mkdirSync(systemBin, { recursive: true });
      mkdirSync(bundledBin, { recursive: true });
      executable(path.join(systemBin, 'node'), scenario.version);
      executable(path.join(systemBin, 'npm'), '11.0.0');
      executable(path.join(bundledBin, 'node'), 'v26.15.0');
      executable(path.join(bundledBin, 'npm'), '11.0.0');

      const result = spawnSync(shell, [bootstrap, '--data-dir', dataDir, '--print-bin'], {
        cwd: process.cwd(),
        encoding: 'utf8',
        env: { ...process.env, PATH: `${systemBin}${path.delimiter}${process.env.PATH || ''}` },
      });
      assert.equal(result.status, 0, result.stderr || 'runtime bootstrap exited unsuccessfully');
      assert.equal(result.stdout.trim(), scenario.expected === 'system' ? systemBin : bundledBin);
    });
  }
});
