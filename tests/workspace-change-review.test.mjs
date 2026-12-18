import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { workspaceChangeReviewStep } = load('./packages/agent-core/workspace-change-review');
const { AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_ENTRIES, readAgentProjectWorkspaceSnapshot } = load('./packages/contracts/project-terminal');
const { createProjectTerminalPort } = load('./lib/agent/project-terminal');

const file = (path, digest, size = 1) => ({ path, digest, size });
const snapshot = (files, complete = true, directoryKey = 'a'.repeat(64)) => ({ version: 1, directoryKey, complete, files });

function snapshotPort(directory, runs = []) {
  return createProjectTerminalPort({
    listAuthorizedRoots: () => [directory],
    runSandboxedCommand: async (request, options) => {
      runs.push({ request, options });
      const match = /node -e "eval\(Buffer\.from\('([A-Za-z0-9+/=]+)'/u.exec(request.command);
      assert.ok(match, 'snapshot command should contain the fixed encoded reader');
      const script = Buffer.from(match[1], 'base64').toString('utf8');
      const result = spawnSync(process.execPath, ['-e', script], {
        cwd: request.directory, encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024,
      });
      return {
        id: options.id, label: options.label, executable: 'test sandbox', args: [], directory: request.directory,
        state: result.status === 0 ? 'succeeded' : 'failed', exitCode: result.status,
        durationMs: 1, stdout: result.stdout || '', stderr: result.stderr || '', outputTruncated: false, started: true,
      };
    },
  });
}

test('workspace change review reports only observed additions, modifications and deletions', () => {
  const before = snapshot([file('keep.ts', '1'.repeat(64)), file('edit.ts', '2'.repeat(64)), file('remove.ts', '3'.repeat(64))]);
  const after = snapshot([file('keep.ts', '1'.repeat(64)), file('edit.ts', '4'.repeat(64)), file('new.ts', '5'.repeat(64))]);

  const step = workspaceChangeReviewStep('run:workspace-review', before, after, 12.6);

  assert.equal(step.kind, 'workspace');
  assert.equal(step.coverage, 'complete');
  assert.equal(step.state, 'succeeded');
  assert.deepEqual(step.files, [
    { path: 'edit.ts', change: 'modified' },
    { path: 'new.ts', change: 'added' },
    { path: 'remove.ts', change: 'deleted' },
  ]);
  assert.equal(step.totalChanges, 3);
  assert.equal(step.durationMs, 13);
});

test('workspace review does not claim complete results when either snapshot is partial or unavailable', () => {
  const before = snapshot([file('known.ts', '1'.repeat(64))], false);
  const partial = workspaceChangeReviewStep('partial', before, snapshot([file('known.ts', '2'.repeat(64))]), 1);
  const missing = workspaceChangeReviewStep('missing', before, null, 1);

  assert.equal(partial.coverage, 'partial');
  assert.equal(partial.state, 'unknown');
  assert.equal(partial.reason, 'partial_snapshot');
  assert.equal(missing.coverage, 'unavailable');
  assert.equal(missing.reason, 'final_snapshot_unavailable');
});

test('workspace snapshots reject unsafe paths, oversized entries and duplicate paths', () => {
  const valid = snapshot([file('src/app.ts', '1'.repeat(64), 100)]);
  assert.deepEqual(readAgentProjectWorkspaceSnapshot(valid), valid);
  assert.equal(readAgentProjectWorkspaceSnapshot(snapshot([file('../secret', '1'.repeat(64))])), null);
  assert.equal(readAgentProjectWorkspaceSnapshot(snapshot([file('large.bin', '1'.repeat(64), 1024 * 1024 + 1)])), null);
  assert.equal(readAgentProjectWorkspaceSnapshot(snapshot([file('same.ts', '1'.repeat(64)), file('same.ts', '2'.repeat(64))])), null);
});

test('workspace change lists remain bounded while retaining an exact total count', () => {
  const before = snapshot([]);
  const after = snapshot(Array.from({ length: 130 }, (_, index) => file(`src/${index}.ts`, String(index).padStart(64, '0'))));

  const step = workspaceChangeReviewStep('bounded', before, after, 1);

  assert.equal(step.totalChanges, 130);
  assert.equal(step.files.length, 100);
  assert.equal(step.filesTruncated, true);
});

test('authorized terminal snapshots run read-only inside the selected project and produce a usable diff', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'sanmao-agent-workspace-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(path.join(directory, 'src'));
  await mkdir(path.join(directory, '.git'));
  await mkdir(path.join(directory, 'node_modules'));
  await writeFile(path.join(directory, 'src', 'edit.ts'), 'before');
  await writeFile(path.join(directory, 'src', 'delete.ts'), 'delete');
  await writeFile(path.join(directory, '.git', 'config'), 'private git data');
  await writeFile(path.join(directory, 'node_modules', 'generated.js'), 'dependency');

  const runs = [];
  const port = snapshotPort(directory, runs);

  const baseline = await port.snapshotWorkspace(directory);
  assert.ok(baseline?.complete);
  assert.deepEqual(baseline.files.map(({ path }) => path), ['src/delete.ts', 'src/edit.ts']);
  assert.equal(runs[0].options.readOnly, true);
  assert.equal(runs[0].request.directory, directory);

  await writeFile(path.join(directory, 'src', 'edit.ts'), 'after');
  await writeFile(path.join(directory, 'src', 'new.ts'), 'new');
  await rm(path.join(directory, 'src', 'delete.ts'));
  const current = await port.snapshotWorkspace(directory);
  const changes = workspaceChangeReviewStep('run:workspace-review', baseline, current, 1);

  assert.equal(changes.coverage, 'complete');
  assert.deepEqual(changes.files, [
    { path: 'src/delete.ts', change: 'deleted' },
    { path: 'src/edit.ts', change: 'modified' },
    { path: 'src/new.ts', change: 'added' },
  ]);
});

test('workspace snapshot bounds lazy directory traversal and reports incomplete coverage', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'sanmao-agent-wide-workspace-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const wideDirectory = path.join(directory, 'wide');
  await mkdir(wideDirectory);
  for (let index = 0; index <= AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_ENTRIES; index += 1) {
    mkdirSync(path.join(wideDirectory, `entry-${index}`));
  }

  const snapshot = await snapshotPort(directory).snapshotWorkspace(directory);

  assert.ok(snapshot);
  assert.equal(snapshot.complete, false);
  assert.deepEqual(snapshot.files, []);
});
