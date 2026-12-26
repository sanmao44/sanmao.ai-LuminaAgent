import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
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

test('project archive preserves built deliverables while excluding protected and dependency data', async (t) => {
  const { root, port } = await fixture(t);
  const project = path.join(root, 'tools', 'tiny-tool');
  await mkdir(path.join(project, 'src'), { recursive: true });
  await mkdir(path.join(project, 'dist'), { recursive: true });
  await mkdir(path.join(project, 'build'), { recursive: true });
  await mkdir(path.join(project, '.next', 'cache'), { recursive: true });
  await mkdir(path.join(project, 'node_modules', 'ignore-me'), { recursive: true });
  await mkdir(path.join(project, '.git'), { recursive: true });
  await writeFile(path.join(project, 'package.json'), '{"scripts":{"start":"node src/main.js"}}');
  await writeFile(path.join(project, 'src', 'main.js'), 'console.log("final version")');
  await writeFile(path.join(project, 'dist', 'tiny-tool.exe'), Buffer.from([0x4d, 0x5a, 0, 1]));
  await writeFile(path.join(project, 'build', 'release.bin'), Buffer.from([0x7f, 0x45, 0x4c, 0x46]));
  await writeFile(path.join(project, '.env'), 'SECRET=hidden');
  await writeFile(path.join(project, 'node_modules', 'ignore-me', 'index.js'), 'ignored dependency');
  await writeFile(path.join(project, '.git', 'config'), 'ignored repository metadata');
  await writeFile(path.join(project, '.next', 'cache', 'entry'), 'ignored build cache');

  const result = await port.collectArtifactFiles({ directory: root, path: 'tools/tiny-tool' });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.files.map((file) => file.path).sort(), ['build/release.bin', 'dist/tiny-tool.exe', 'package.json', 'src/main.js']);
  assert.equal(new TextDecoder().decode(result.files.find((file) => file.path === 'src/main.js')?.data), 'console.log("final version")');
  assert.deepEqual(Buffer.from(result.files.find((file) => file.path === 'dist/tiny-tool.exe')?.data || []), Buffer.from([0x4d, 0x5a, 0, 1]));
  assert.equal(result.totalBytes, Buffer.byteLength('{"scripts":{"start":"node src/main.js"}}') + Buffer.byteLength('console.log("final version")') + 8);

  const outside = await port.collectArtifactFiles({ directory: root, path: '../sibling' });
  assert.equal(outside.ok, false, 'the internal archive port still enforces the selected project boundary');
});

test('download writes user-authorized public bytes into the project and verifies SHA-256', async (t) => {
  const { root } = await fixture(t);
  const source = Buffer.from([0, 1, 2, 255, 13, 10]);
  const url = 'https://downloads.example.org/releases/tool.zip';
  const port = createAgentProjectFilesystemPort({
    listAuthorizedRoots: () => [root], listAuthorizedWriteRoots: () => [root], dataDir: path.join(root, 'private-data'),
    requestPublicHttps: async (target, init) => {
      assert.equal(String(target), url);
      assert.equal(init.redirect, undefined, 'the pinned adapter itself forces redirect:error');
      return { response: new Response(source, { status: 200, headers: { 'content-length': String(source.length), 'content-type': 'application/zip' } }), dispose: async () => {} };
    },
  });
  const result = await port.execute({
    directory: root,
    request: { operation: 'download', url },
    allowedPublicDownloadUrls: [url],
  });
  assert.equal(result.ok, true);
  assert.equal(result.path, 'tool.zip');
  assert.equal(result.verified, true);
  assert.equal(result.sizeBytes, source.length);
  assert.match(result.sha256, /^[a-f0-9]{64}$/u);
  assert.deepEqual(await readFile(path.join(root, 'tool.zip')), source);
});

test('download rejects model-invented URLs, project traversal, and private DNS before writing', async (t) => {
  const { root } = await fixture(t);
  let requests = 0;
  const port = createAgentProjectFilesystemPort({
    listAuthorizedRoots: () => [root], listAuthorizedWriteRoots: () => [root], dataDir: path.join(root, 'private-data'),
    requestPublicHttps: async () => { requests += 1; throw new Error('unexpected network request'); },
  });
  const url = 'https://downloads.example.org/releases/tool.zip';
  const invented = await port.execute({ directory: root, request: { operation: 'download', url }, allowedPublicDownloadUrls: [] });
  assert.equal(invented.ok, false);
  const traversal = await port.execute({ directory: root, request: { operation: 'download', url, path: '../escape.zip' }, allowedPublicDownloadUrls: [url] });
  assert.equal(traversal.ok, false);
  assert.equal(requests, 0);

  const { createPinnedPublicHttpsRequest } = requireTs('./lib/mcp/public-remote');
  await assert.rejects(createPinnedPublicHttpsRequest(url, {}, {
    resolveAddresses: async () => [{ address: '127.0.0.1', family: 4 }],
    createDispatcher: () => ({ async destroy() {} }),
    fetchAsset: async () => { requests += 1; return new Response(); },
  }), /非公网 IP/u);
  assert.equal(requests, 0);
});

test('download rejects redirected, over-limit, and empty responses without creating the target', async (t) => {
  const { root } = await fixture(t);
  const url = 'https://downloads.example.org/releases/tool.zip';
  let response = new Response(null, { status: 302, headers: { location: 'https://other.example/file.zip' } });
  const port = createAgentProjectFilesystemPort({
    listAuthorizedRoots: () => [root], listAuthorizedWriteRoots: () => [root], dataDir: path.join(root, 'private-data'),
    requestPublicHttps: async () => ({ response, dispose: async () => {} }),
  });
  const redirected = await port.execute({ directory: root, request: { operation: 'download', url }, allowedPublicDownloadUrls: [url] });
  assert.equal(redirected.ok, false);
  assert.equal(await stat(path.join(root, 'tool.zip')).then(() => true, () => false), false);

  response = new Response(new Uint8Array(20 * 1024 * 1024 + 1), { status: 200 });
  const oversized = await port.execute({ directory: root, request: { operation: 'download', url }, allowedPublicDownloadUrls: [url] });
  assert.equal(oversized.ok, false);
  assert.equal(await stat(path.join(root, 'tool.zip')).then(() => true, () => false), false);

  response = new Response(null, { status: 200 });
  const empty = await port.execute({ directory: root, request: { operation: 'download', url }, allowedPublicDownloadUrls: [url] });
  assert.equal(empty.ok, false);
  assert.equal(await stat(path.join(root, 'tool.zip')).then(() => true, () => false), false);
});
