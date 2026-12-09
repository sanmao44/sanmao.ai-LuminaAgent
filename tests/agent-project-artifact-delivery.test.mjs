import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

test('an artifact saves only into the selected writable project and never overwrites', async (t) => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'sanmao-project-artifact-'));
  const previousDataDir = process.env.SANMAO_DATA_DIR;
  t.after(async () => {
    if (previousDataDir === undefined) delete process.env.SANMAO_DATA_DIR;
    else process.env.SANMAO_DATA_DIR = previousDataDir;
    await rm(temporary, { recursive: true, force: true });
  });
  const dataDir = path.join(temporary, 'data');
  const project = path.join(temporary, 'project');
  const sibling = path.join(temporary, 'sibling');
  await Promise.all([mkdir(project), mkdir(sibling)]);
  process.env.SANMAO_DATA_DIR = dataDir;

  const load = createTsRequire(process.cwd());
  const { addFilesystemRoot, setFilesystemRootWrite } = load('./lib/mcp/filesystem-roots');
  const { createArtifactStore } = load('./lib/artifacts/storage');
  const { createProjectArtifactDelivery } = load('./lib/agent/project-artifact-delivery');
  const { saveAgentProjectArtifact } = load('./apps/api/agent-project-artifact-application');
  const root = addFilesystemRoot(project, { write: true })[0];
  const store = createArtifactStore({ root: path.join(temporary, 'artifacts'), cleanup: false });
  const artifact = await store.save({ kind: 'file', name: 'result.txt', data: Buffer.from('verified output', 'utf8') });
  const delivery = createProjectArtifactDelivery({ store });

  const saved = await saveAgentProjectArtifact({ artifactId: artifact.id, directory: root }, delivery);
  assert.deepEqual(saved, { ok: true, artifactId: artifact.id, fileName: 'result.txt', size: 15 });
  assert.equal(await readFile(path.join(project, 'result.txt'), 'utf8'), 'verified output');
  assert.equal('directory' in saved, false, 'the response does not disclose a host path');

  const collision = await saveAgentProjectArtifact({ artifactId: artifact.id, directory: root }, delivery);
  assert.deepEqual(collision, { ok: true, artifactId: artifact.id, fileName: 'result (2).txt', size: 15 });
  assert.equal(await readFile(path.join(project, 'result.txt'), 'utf8'), 'verified output');
  assert.equal(await readFile(path.join(project, 'result (2).txt'), 'utf8'), 'verified output');

  const denied = await saveAgentProjectArtifact({ artifactId: artifact.id, directory: sibling }, delivery);
  assert.equal(denied.ok, false);
  assert.equal(denied.errorCode, 'PROJECT_NOT_AUTHORIZED');
  assert.equal((await readFile(path.join(sibling, 'result.txt')).catch(() => null)), null);

  setFilesystemRootWrite(root, false);
  const readOnly = await saveAgentProjectArtifact({ artifactId: artifact.id, directory: root }, delivery);
  assert.equal(readOnly.ok, false);
  assert.equal(readOnly.errorCode, 'PROJECT_READ_ONLY');

  const invalidId = await saveAgentProjectArtifact({ artifactId: '../bad', directory: root }, delivery);
  assert.equal(invalidId.ok, false);
  assert.equal(invalidId.errorCode, 'INVALID_ARTIFACT_ID');
});
