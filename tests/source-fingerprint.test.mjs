import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { calculateSourceFingerprint } from '../scripts/source-fingerprint.mjs';

async function createSourceRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-source-fingerprint-'));
  await mkdir(path.join(root, 'app', 'nested'), { recursive: true });
  await mkdir(path.join(root, 'components'), { recursive: true });
  await writeFile(path.join(root, 'components', 'Card.tsx'), 'export const Card = 1;\n');
  await writeFile(path.join(root, 'app', 'nested', 'page.tsx'), 'export default 1;\n');
  await writeFile(path.join(root, 'package.json'), '{"name":"fixture"}\n');
  await writeFile(path.join(root, '.env.local'), 'TOKEN=fixture\n');
  return root;
}

test('source fingerprint is stable across read concurrency', async (t) => {
  const root = await createSourceRoot();
  t.after(() => rm(root, { recursive: true, force: true }));

  const sequential = await calculateSourceFingerprint(root, { concurrency: 1 });
  const concurrent = await calculateSourceFingerprint(root, { concurrency: 8 });
  assert.equal(concurrent, sequential);
  assert.match(concurrent, /^[a-f0-9]{64}$/);
});

test('source fingerprint detects same-size content edits when modification time is restored', async (t) => {
  const root = await createSourceRoot();
  t.after(() => rm(root, { recursive: true, force: true }));

  const target = path.join(root, 'app', 'nested', 'page.tsx');
  const original = await calculateSourceFingerprint(root);
  const details = await stat(target);
  await writeFile(target, 'export default 2;\n');
  await utimes(target, details.atime, details.mtime);

  assert.equal((await readFile(target)).length, details.size);
  assert.notEqual(await calculateSourceFingerprint(root), original);
});

test('source fingerprint includes added files and returns to its prior value after deletion', async (t) => {
  const root = await createSourceRoot();
  t.after(() => rm(root, { recursive: true, force: true }));

  const before = await calculateSourceFingerprint(root);
  const addedFile = path.join(root, 'public', 'icon.svg');
  await mkdir(path.dirname(addedFile), { recursive: true });
  await writeFile(addedFile, '<svg />');
  const afterAdd = await calculateSourceFingerprint(root);
  await rm(addedFile);

  assert.notEqual(afterAdd, before);
  assert.equal(await calculateSourceFingerprint(root), before);
});

test('source fingerprint ignores Next generated type globs but still detects authored tsconfig changes', async (t) => {
  const root = await createSourceRoot();
  t.after(() => rm(root, { recursive: true, force: true }));
  const configPath = path.join(root, 'tsconfig.json');
  const authoredConfig = {
    compilerOptions: { strict: true, noEmit: true },
    include: ['next-env.d.ts', '**/*.ts', '**/*.tsx'],
    exclude: ['node_modules'],
  };
  await writeFile(configPath, JSON.stringify(authoredConfig, null, 2));
  const beforeBuild = await calculateSourceFingerprint(root);

  await writeFile(configPath, JSON.stringify({
    ...authoredConfig,
    include: [...authoredConfig.include,
      '.next-runtime-restart-1234/types/**/*.ts',
      '.next-runtime-restart-1234/dev/types/**/*.ts',
      '.next/types/**/*.ts'],
  }, null, 2));
  assert.equal(await calculateSourceFingerprint(root), beforeBuild);

  await writeFile(configPath, JSON.stringify({
    ...authoredConfig,
    compilerOptions: { ...authoredConfig.compilerOptions, strict: false },
    include: [...authoredConfig.include, '.next-runtime-restart-1234/types/**/*.ts'],
  }, null, 2));
  assert.notEqual(await calculateSourceFingerprint(root), beforeBuild);
});
test('an application-only or runtime-only edit invalidates a build even with preserved modification times', async t => {
  const root = await createSourceRoot();
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const file of ['apps/api/agent-application.ts', 'packages/agent-core/request-planning.ts', 'instrumentation.node.ts', 'instrumentation.ts']) {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, 'export const version = 1;');
    const before = await calculateSourceFingerprint(root);
    const saved = await stat(target);
    await writeFile(target, 'export const version = 2;');
    await utimes(target, saved.atime, saved.mtime);
    assert.notEqual(await calculateSourceFingerprint(root), before, file);
  }
  const original = await calculateSourceFingerprint(root);
  for (const folder of ['.data', '.next', 'apps/api/node_modules', 'packages/agent-core/.next']) {
    await mkdir(path.join(root, folder), { recursive: true });
    await writeFile(path.join(root, folder, 'generated.js'), 'cache');
  }
  assert.equal(await calculateSourceFingerprint(root), original);
});

test('runtime status reports the running build and flags a replaced on-disk build even when source matches', async t => {
  const { createTsRequire } = await import('./ts-require.mjs');
  const root = await createSourceRoot();
  const project = process.cwd();
  const previousBuild = process.env.SANMAO_BUILD_ID;
  const previousDist = process.env.SANMAO_QA_DIST_DIR;
  t.after(() => rm(root, { recursive: true, force: true }));
  try {
    process.env.SANMAO_BUILD_ID = 'pinned-build';
    process.env.SANMAO_QA_DIST_DIR = '.next-isolated';
    const nc = path.join(root, '.next-isolated');
    await mkdir(nc);
    const fingerprint = await calculateSourceFingerprint(root);
    await writeFile(path.join(nc, '.sanmao-source-fingerprint'), fingerprint);
    await writeFile(path.join(nc, 'BUILD_ID'), 'pinned-build');
    process.chdir(root);
    const service = createTsRequire(project, { './runtime-operation': {
      getRuntimeDrainStatus: async () => ({}),
      recoverUnclaimedRuntimeRestart: async () => null,
    },
      './data-paths': { resolveLocalDataDir: () => root } })('./lib/runtime-service');
    const current = await service.getRuntimeStatus();
    assert.equal(current.sourceFingerprint, fingerprint);
    assert.equal(current.sourceStale, false);
    await writeFile(path.join(nc, 'BUILD_ID'), 'different-build');
    const stale = await service.getRuntimeStatus();
    assert.equal(stale.buildId, 'pinned-build');
    assert.equal(stale.sourceStale, true);
    assert.equal((await service.getRuntimeIdentity()).buildId, stale.buildId);
  } finally {
    process.chdir(project);
    if (previousBuild === undefined) delete process.env.SANMAO_BUILD_ID; else process.env.SANMAO_BUILD_ID = previousBuild;
    if (previousDist === undefined) delete process.env.SANMAO_QA_DIST_DIR; else process.env.SANMAO_QA_DIST_DIR = previousDist;
  }
});
