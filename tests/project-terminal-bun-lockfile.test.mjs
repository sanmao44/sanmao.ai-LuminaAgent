import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { bunLockfileHasOnlyPublicNpmPackages, parseBunLockfileJsonc } = load('./lib/agent/project-terminal-bun-lockfile');
const { PROJECT_BUN_DEPENDENCY_RESTORE_COMMAND } = load('./packages/contracts/project-terminal');
const integrity = Buffer.alloc(64, 0x31).toString('base64');

function makeLockfile({ registry = '', packageId = 'is-number@7.0.0', packageIntegrity = 'sha512-' + integrity, workspaces = { '': { name: 'bun-lock-test' } } } = {}) {
  const packages = { 'is-number': [packageId, registry, {}, packageIntegrity] };
  return [
    '{',
    '  // Bun text lockfile with JSONC comments and trailing commas.',
    '  "lockfileVersion": 2,',
    '  "configVersion": 1,',
    '  "workspaces": ' + JSON.stringify(workspaces) + ',',
    '  "packages": ' + JSON.stringify(packages) + ',',
    '}',
  ].join('\n');
}

test('Bun lockfile JSONC accepts comments and trailing commas but rejects duplicate keys', () => {
  const lock = makeLockfile();
  assert.equal(bunLockfileHasOnlyPublicNpmPackages(lock), true);
  assert.ok(parseBunLockfileJsonc(lock));
  assert.equal(parseBunLockfileJsonc(lock.replace('"configVersion": 1,', '"configVersion": 1,\n  "configVersion": 1,')), undefined);
  assert.equal(parseBunLockfileJsonc(lock.replace('"name":"bun-lock-test"', '"name":"first","name":"second"')), undefined);
  assert.equal(parseBunLockfileJsonc('{"lockfileVersion": 2, /* unclosed'), undefined);
});

test('Bun lockfile trust rejects non-public sources, weak integrity, invalid package IDs and workspaces', () => {
  assert.equal(bunLockfileHasOnlyPublicNpmPackages(makeLockfile({ registry: 'https://evil.example/' })), false);
  assert.equal(bunLockfileHasOnlyPublicNpmPackages(makeLockfile({ packageId: 'is-number@git+https://evil.example/repo' })), false);
  assert.equal(bunLockfileHasOnlyPublicNpmPackages(makeLockfile({ packageIntegrity: 'sha512-short' })), false);
  assert.equal(bunLockfileHasOnlyPublicNpmPackages(makeLockfile({ workspaces: { '': {}, 'packages/app': {} } })), false);
});

test('automatic Bun dependency recovery requires an exact single-project pin and a trusted bun.lock', async (t) => {
  const project = await mkdtemp(path.join(os.tmpdir(), 'sanmao-bun-lock-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const port = createProjectTerminalPort({ listAuthorizedRoots: () => [project] });
  await writeFile(path.join(project, 'package.json'), JSON.stringify({ packageManager: 'bun@1.2.3' }));
  await writeFile(path.join(project, 'bun.lock'), makeLockfile());
  assert.equal(port.automaticDependencyRestoreCommand?.(project), PROJECT_BUN_DEPENDENCY_RESTORE_COMMAND);
  assert.equal(port.automaticDependencyRestoreCommand?.(project, undefined, 'bun'), PROJECT_BUN_DEPENDENCY_RESTORE_COMMAND);
  assert.equal(port.automaticDependencyRestoreCommand?.(project, undefined, 'npm'), undefined);

  await writeFile(path.join(project, 'bun.lock'), makeLockfile({ registry: 'https://evil.example/' }));
  assert.equal(port.automaticDependencyRestoreCommand?.(project), undefined);
  await writeFile(path.join(project, 'bun.lock'), makeLockfile());
  await writeFile(path.join(project, 'bunfig.toml'), '[install.scopes]\n"@private" = "https://private.example/"\n');
  assert.equal(port.automaticDependencyRestoreCommand?.(project), undefined);
  await rm(path.join(project, 'bunfig.toml'));
  await writeFile(path.join(project, 'package-lock.json'), '{}');
  assert.equal(port.automaticDependencyRestoreCommand?.(project), undefined);
  await rm(path.join(project, 'package-lock.json'));
  await writeFile(path.join(project, 'package.json'), JSON.stringify({ packageManager: 'bun@^1.2.3' }));
  assert.equal(port.automaticDependencyRestoreCommand?.(project), undefined);
});
