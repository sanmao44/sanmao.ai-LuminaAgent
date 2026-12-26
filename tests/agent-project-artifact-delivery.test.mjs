import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

test('new generated artifacts save to the selected project without granting general file writes and never overwrite', async (t) => {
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
  const { isValidArtifactId } = load('./lib/artifacts/index');
  const { createProjectArtifactDelivery } = load('./lib/agent/project-artifact-delivery');
  const { createTurnProjectArtifactDelivery, saveAgentProjectArtifact } = load('./apps/api/agent-project-artifact-application');
  const root = addFilesystemRoot(project, { write: false })[0];
  const store = createArtifactStore({ root: path.join(temporary, 'artifacts'), cleanup: false });
  const artifact = await store.save({ kind: 'file', name: 'result.txt', data: Buffer.from('verified output', 'utf8') });
  const delivery = createProjectArtifactDelivery({ store });
  const turnDelivery = createTurnProjectArtifactDelivery({ directory: root, delivery, signal: new AbortController().signal });
  const generated = await turnDelivery.file({ name: 'result.txt', mimeType: 'text/plain', size: 15, artifactId: artifact.id });
  assert.deepEqual({ projectSaved: generated.projectSaved, projectFileName: generated.projectFileName }, { projectSaved: true, projectFileName: 'result.txt' },
    'an explicitly selected read-only project receives new generated outputs without granting the general filesystem write capability');
  assert.equal(await readFile(path.join(project, 'result.txt'), 'utf8'), 'verified output');

  const imageBytes = Buffer.from('verified generated image bytes');
  const imageDelivery = createProjectArtifactDelivery({ store, readImage: async () => new Uint8Array(imageBytes) });
  const imageTurnDelivery = createTurnProjectArtifactDelivery({ directory: root, delivery: imageDelivery, signal: new AbortController().signal });
  const imageFile = await imageTurnDelivery.image('/api/storage/file?name=generated.png');
  assert.equal(imageFile.projectSaved, true, 'image generation also saves into the selected project without broad filesystem write access');
  assert.equal(imageFile.projectFileName, 'generated.png');
  assert.deepEqual(await readFile(path.join(project, 'generated.png')), imageBytes);

  const videoStorage = path.join(temporary, 'video-storage');
  await mkdir(videoStorage);
  const videoSource = path.join(videoStorage, 'source-video.mp4');
  const videoBytes = Buffer.from('verified downloaded video bytes');
  await writeFile(videoSource, videoBytes);
  const video = await turnDelivery.localFile({
    name: 'source-video.mp4', mimeType: 'video/mp4', size: videoBytes.length, downloadUrl: '/api/storage/video?name=source-video.mp4',
  }, videoSource, videoStorage);
  assert.equal(video.projectSaved, true, 'video downloads are copied to the selected project through a narrow local-output port');
  assert.equal(video.projectFileName, 'source-video.mp4');
  assert.deepEqual(await readFile(path.join(project, 'source-video.mp4')), videoBytes);
  const videoCollision = await turnDelivery.localFile({
    name: 'source-video.mp4', mimeType: 'video/mp4', size: videoBytes.length, downloadUrl: '/api/storage/video?name=source-video.mp4',
  }, videoSource, videoStorage);
  assert.equal(videoCollision.projectFileName, 'source-video (2).mp4', 'local media delivery never overwrites an existing project file');
  assert.deepEqual(await readFile(path.join(project, 'source-video.mp4')), videoBytes);
  const escapedSource = path.join(sibling, 'outside.mp4');
  await writeFile(escapedSource, 'not in the configured video output root');
  const escaped = await turnDelivery.localFile({
    name: 'outside.mp4', mimeType: 'video/mp4', size: 1, downloadUrl: '/api/storage/video?name=outside.mp4',
  }, escapedSource, videoStorage);
  assert.equal(escaped.projectSaved, undefined);
  assert.match(escaped.projectSaveError, /不在本轮允许的输出目录/u);
  assert.equal(await readFile(path.join(project, 'outside.mp4')).catch(() => null), null);

  const agentArtifact = await store.save({ kind: 'file', name: 'agent-output.docx', data: Buffer.from('agent generated output', 'utf8') });
  const { executeArtifactCapability } = load('./packages/tool-runtime/artifact-capability');
  const state = { generatedFiles: [], generatedArtifactCount: 0 };
  const toolResult = await executeArtifactCapability({
    state,
    call: { id: 'agent-project-delivery', function: { name: 'document_generate' } },
    args: { filename: 'agent-output.docx', markdown: '# Agent output' },
    signal: new AbortController().signal,
    infrastructure: {
      maxPerTurn: 6,
      isValidArtifactId,
      getStorageRoots: () => [],
      generateDocumentArtifact: async () => ({ artifact: agentArtifact, warnings: [] }),
      saveArtifactToProject: turnDelivery.saveArtifact,
    },
  });
  const agentPayload = JSON.parse(String(toolResult.content));
  assert.equal(agentPayload.savedToProject, 'agent-output.docx');
  assert.equal(state.generatedFiles[0].projectSaved, true);
  assert.equal(await readFile(path.join(project, 'agent-output.docx'), 'utf8'), 'agent generated output');
  const saved = await saveAgentProjectArtifact({ artifactId: artifact.id, directory: root }, delivery);
  assert.deepEqual(saved, { ok: true, artifactId: artifact.id, fileName: 'result (2).txt', size: 15 });
  assert.equal(await readFile(path.join(project, 'result.txt'), 'utf8'), 'verified output');
  assert.equal(await readFile(path.join(project, 'result (2).txt'), 'utf8'), 'verified output');
  assert.equal('directory' in saved, false, 'the response does not disclose a host path');

  const collision = await saveAgentProjectArtifact({ artifactId: artifact.id, directory: root }, delivery);
  assert.deepEqual(collision, { ok: true, artifactId: artifact.id, fileName: 'result (3).txt', size: 15 });
  assert.equal(await readFile(path.join(project, 'result.txt'), 'utf8'), 'verified output');
  assert.equal(await readFile(path.join(project, 'result (2).txt'), 'utf8'), 'verified output');
  assert.equal(await readFile(path.join(project, 'result (3).txt'), 'utf8'), 'verified output');

  const denied = await saveAgentProjectArtifact({ artifactId: artifact.id, directory: sibling }, delivery);
  assert.equal(denied.ok, false);
  assert.equal(denied.errorCode, 'PROJECT_NOT_AUTHORIZED');
  assert.equal((await readFile(path.join(sibling, 'result.txt')).catch(() => null)), null);

  setFilesystemRootWrite(root, false);
  const readOnly = await saveAgentProjectArtifact({ artifactId: artifact.id, directory: root }, delivery);
  assert.equal(readOnly.ok, true, 'authorized project delivery remains independent from broad filesystem write access');
  assert.equal(readOnly.fileName, 'result (4).txt');
  assert.equal(await readFile(path.join(project, 'result (4).txt'), 'utf8'), 'verified output');

  const invalidId = await saveAgentProjectArtifact({ artifactId: '../bad', directory: root }, delivery);
  assert.equal(invalidId.ok, false);
  assert.equal(invalidId.errorCode, 'INVALID_ARTIFACT_ID');
});

test('已验证的 create_tree 项目生成真实可解压的交付 ZIP', async (t) => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'sanmao-project-deliverable-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const project = path.join(temporary, 'project');
  await mkdir(project);
  const load = createTsRequire(process.cwd());
  const { createAgentProjectFilesystemPort } = load('./lib/agent/project-filesystem');
  const { createArtifactStore, generateArchiveArtifact, readArchiveEntries } = load('./lib/artifacts/index');
  const { createProjectTreeArchive, observeProjectTreeDeliveryReceipts } = load('./apps/api/agent-project-artifact-application');
  const store = createArtifactStore({ root: path.join(temporary, 'artifacts'), cleanup: false });
  const filesystem = createAgentProjectFilesystemPort({
    listAuthorizedRoots: () => [project], listAuthorizedWriteRoots: () => [project], dataDir: path.join(temporary, 'data'),
  });
  const written = await filesystem.execute({ directory: project, request: {
    operation: 'create_tree', path: 'tools/tiny-tool', files: [
      { path: 'package.json', content: '{"scripts":{"start":"node src/main.js"}}' },
      { path: 'src/main.js', content: 'console.log("initial")' },
    ],
  }, writeAuthorization: 'full-access-selected-project' });
  assert.equal(written.ok, true);
  await writeFile(path.join(project, 'tools', 'tiny-tool', 'src', 'main.js'), 'console.log("verified final")');
  await mkdir(path.join(project, 'tools', 'tiny-tool', 'dist'), { recursive: true });
  await writeFile(path.join(project, 'tools', 'tiny-tool', 'dist', 'tiny-tool.exe'), Buffer.from([0x4d, 0x5a, 0, 1]));

  const evidence = { verifiedTerminalAfterWrite: false };
  observeProjectTreeDeliveryReceipts({
    evidence,
    calls: [
      { id: 'tree', function: { name: 'project_files_write' } },
      { id: 'run', function: { name: 'project_terminal' } },
    ],
    results: [
      { tool_call_id: 'tree', content: JSON.stringify(written) },
      { tool_call_id: 'run', content: JSON.stringify({ ok: true, exitCode: 0, background: false }) },
    ],
    writeToolName: 'project_files_write', terminalToolName: 'project_terminal',
  });
  assert.equal(evidence.projectPath, 'tools/tiny-tool');
  assert.equal(evidence.verifiedTerminalAfterWrite, true);

  const file = await createProjectTreeArchive({
    directory: project,
    projectPath: evidence.projectPath,
    filesystem,
    signal: new AbortController().signal,
    generate: (input, _store, options) => generateArchiveArtifact(input, store, options),
  });
  assert.equal(file.name, 'tiny-tool-项目交付包.zip');
  assert.match(file.downloadUrl, /^\/api\/artifacts\/[0-9a-f-]{36}$/u);
  assert.ok(file.size > 0);
  const stored = await store.read(file.artifactId);
  assert.ok(stored);
  const entries = readArchiveEntries(await readFile(stored.filePath));
  assert.deepEqual(Object.keys(entries).sort(), ['dist/tiny-tool.exe', 'package.json', 'src/main.js']);
  assert.equal(new TextDecoder().decode(entries['src/main.js']), 'console.log("verified final")');
  assert.deepEqual(Buffer.from(entries['dist/tiny-tool.exe']), Buffer.from([0x4d, 0x5a, 0, 1]));
});
