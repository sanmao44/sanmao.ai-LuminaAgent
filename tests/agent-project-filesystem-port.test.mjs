import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const requireTs = createTsRequire(process.cwd());
const { createAgentProjectFilesystemPort } = requireTs('./lib/agent/project-filesystem');
const { executeProjectFilesystemCapability } = requireTs('./packages/tool-runtime/project-filesystem-capability');
const { projectFilesWriteTool } = requireTs('./lib/tools/project-filesystem');

async function fixture(t) {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'sanmao-project-files-'));
  const root = path.join(parent, 'authorized-project');
  const dataDir = path.join(parent, 'application-data');
  await Promise.all([mkdir(root), mkdir(dataDir)]);
  t.after(() => rm(parent, { recursive: true, force: true }));
  const port = createAgentProjectFilesystemPort({
    listAuthorizedRoots: () => [root],
    listAuthorizedWriteRoots: () => [root],
    dataDir,
  });
  return { root, port };
}

function treeCall(args) {
  return {
    id: 'project-tree-call',
    function: { name: 'project_files_write', arguments: JSON.stringify(args) },
  };
}

test('project_files_write exposes one real create_tree operation for multi-file deliverables', () => {
  assert.ok(projectFilesWriteTool.schema.properties.operation.enum.includes('create_tree'));
  assert.equal(projectFilesWriteTool.schema.properties.files.maxItems, 80);
});

test('create_tree writes nested project files in the authorized project and verifies every file', async (t) => {
  const { root, port } = await fixture(t);
  const controller = new AbortController();
  const execution = await executeProjectFilesystemCapability({
    call: treeCall({
      operation: 'create_tree',
      path: 'tools/hello-world',
      files: [
        { path: 'package.json', content: '{"scripts":{"start":"node src/main.js"}}\n' },
        { path: 'src/main.js', content: 'console.log("hello from project");\n' },
        { path: 'README.md', content: '# Hello World\n\nRun `npm start`.\n' },
      ],
    }),
    args: {
      operation: 'create_tree',
      path: 'tools/hello-world',
      files: [
        { path: 'package.json', content: '{"scripts":{"start":"node src/main.js"}}\n' },
        { path: 'src/main.js', content: 'console.log("hello from project");\n' },
        { path: 'README.md', content: '# Hello World\n\nRun `npm start`.\n' },
      ],
    },
    signal: controller.signal,
    port,
    directory: root,
  });

  assert.equal(execution.result.ok, true);
  assert.equal(execution.result.path, 'tools/hello-world');
  assert.equal(execution.result.verified, true);
  assert.deepEqual(execution.result.createdFiles, ['package.json', 'src/main.js', 'README.md']);
  const saved = await port.execute({ directory: root, request: { operation: 'read', path: 'tools/hello-world/src/main.js' } });
  assert.equal(saved.ok, true);
  assert.match(saved.text, /console\.log\("hello from project"\);/u);
  assert.match(execution.message.content, /读回校验/u);
});

test('create_tree selects a fresh folder name and never overwrites an existing project', async (t) => {
  const { root, port } = await fixture(t);
  await mkdir(path.join(root, 'apps'), { recursive: true });
  await mkdir(path.join(root, 'apps/widget'));
  const result = await port.execute({
    directory: root,
    request: { operation: 'create_tree', path: 'apps/widget', files: [{ path: 'main.py', content: 'print("new")\n' }] },
  });

  assert.equal(result.ok, true);
  assert.equal(result.path, 'apps/widget-2');
  assert.equal(await stat(path.join(root, 'apps/widget')).then((info) => info.isDirectory()), true);
  const saved = await port.execute({ directory: root, request: { operation: 'read', path: 'apps/widget-2/main.py' } });
  assert.equal(saved.ok, true);
  assert.match(saved.text, /print\("new"\)/u);
});

test('create_tree rejects traversal, duplicate paths, sensitive files, and writes outside the writable root', async (t) => {
  const { root, port } = await fixture(t);
  const traversal = await port.execute({
    directory: root,
    request: { operation: 'create_tree', path: 'safe/app', files: [{ path: '../escape.txt', content: 'no' }] },
  });
  assert.equal(traversal.ok, false);
  assert.equal(await stat(path.join(root, 'safe')).then(() => true, () => false), false);

  const duplicate = await port.execute({
    directory: root,
    request: { operation: 'create_tree', path: 'safe/app', files: [{ path: 'main.js', content: '1' }, { path: 'main.js', content: '2' }] },
  });
  assert.equal(duplicate.ok, false);
  assert.equal(await stat(path.join(root, 'safe')).then(() => true, () => false), false);

  const sensitive = await port.execute({
    directory: root,
    request: { operation: 'create_tree', path: 'safe/app', files: [{ path: '.env', content: 'secret=not-written' }] },
  });
  assert.equal(sensitive.ok, false);
  assert.equal(await stat(path.join(root, 'safe')).then(() => true, () => false), false);

  const readOnlyPort = createAgentProjectFilesystemPort({
    listAuthorizedRoots: () => [root], listAuthorizedWriteRoots: () => [], dataDir: path.join(root, 'private-data'),
  });
  const readOnly = await readOnlyPort.execute({
    directory: root,
    request: { operation: 'create_tree', path: 'safe/app', files: [{ path: 'main.js', content: 'no' }] },
  });
  assert.equal(readOnly.ok, false);
  assert.equal(await stat(path.join(root, 'safe')).then(() => true, () => false), false);
});
