import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire, createTsRequireSuite } from './ts-require.mjs';

const load = createTsRequireSuite();
const { resolveLocalDeviceDelivery } = load(process.cwd())('./lib/agent/local-device-delivery');

test('local device delivery exposes only files in the home download root or a writable project download root', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-device-delivery-'));
  const home = path.join(root, 'home');
  const project = path.join(root, 'project');
  const readOnlyProject = path.join(root, 'read-only-project');
  const homeFile = path.join(home, 'Downloads', 'SANMAO.AI', 'installer.exe');
  const projectFile = path.join(project, 'Downloads', 'SANMAO.AI', 'tool.zip');
  const readOnlyFile = path.join(readOnlyProject, 'Downloads', 'SANMAO.AI', 'other.zip');
  const outsideFile = path.join(root, 'outside.txt');
  try {
    await mkdir(path.dirname(homeFile), { recursive: true });
    await mkdir(path.dirname(projectFile), { recursive: true });
    await mkdir(path.dirname(readOnlyFile), { recursive: true });
    await writeFile(homeFile, 'installer');
    await writeFile(projectFile, 'project archive');
    await writeFile(readOnlyFile, 'read only archive');
    await writeFile(outsideFile, 'outside');

    assert.deepEqual(await resolveLocalDeviceDelivery(homeFile, { homeDirectory: home, writeRoots: [project] }), {
      filePath: homeFile, name: 'installer.exe', size: 9,
    });
    assert.deepEqual(await resolveLocalDeviceDelivery(projectFile, { homeDirectory: home, writeRoots: [project] }), {
      filePath: projectFile, name: 'tool.zip', size: 15,
    });
    assert.equal(await resolveLocalDeviceDelivery(readOnlyFile, { homeDirectory: home, writeRoots: [project] }), null);
    assert.equal(await resolveLocalDeviceDelivery(outsideFile, { homeDirectory: home, writeRoots: [project] }), null);
    assert.equal(await resolveLocalDeviceDelivery(path.join(home, 'Downloads', 'SANMAO.AI'), { homeDirectory: home }), null, 'directories are not downloadable artifacts');
    assert.equal(await resolveLocalDeviceDelivery(path.join(homeFile, '..', '..', '..', 'outside.txt'), { homeDirectory: home }), null);

    const revealCalls = [];
    const spawnImpl = (command, args, options) => {
      revealCalls.push({ command, args, options });
      return { once(event, handler) { if (event === 'spawn') handler(); }, unref() {} };
    };
    const revealed = await load(process.cwd())('./lib/agent/local-device-delivery').revealLocalDeviceDelivery(homeFile, {
      homeDirectory: home, writeRoots: [project], platform: 'win32', spawnImpl,
    });
    assert.equal(revealed.name, 'installer.exe');
    assert.deepEqual(revealCalls.map(({ command, args }) => ({ command, args })), [
      { command: 'explorer.exe', args: ['/select,' + homeFile] },
    ]);
    await assert.rejects(load(process.cwd())('./lib/agent/local-device-delivery').revealLocalDeviceDelivery(outsideFile, {
      homeDirectory: home, writeRoots: [project], platform: 'win32', spawnImpl,
    }), /只能打开已核验的本机交付文件/u);
    assert.equal(revealCalls.length, 1, 'a rejected path never reaches the file manager');
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('local device download route authenticates and streams the resolved artifact with a safe attachment name', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-device-stream-'));
  const target = path.join(root, 'installer.exe');
  const bytes = Buffer.from('real installer bytes');
  try {
    await writeFile(target, bytes);
    let resolutions = 0;
    const route = createTsRequire(process.cwd(), {
      '@/lib/auth': { isTrustedAppRequest: (request) => request.headers.get('x-trusted') === 'yes' },
      '@/lib/agent/local-device-delivery': {
        streamLocalDeviceDelivery: async (value) => {
          resolutions += 1;
          return value === target ? new Response(bytes, { headers: { 'content-disposition': 'attachment; filename="installer.exe"', 'content-length': String(bytes.length) } })
            : new Response('Local download not found', { status: 404 });
        },
      },
    })('./app/api/agent/download/route');

    const denied = await route.GET(new Request('http://localhost/api/agent/download?path=x'));
    assert.equal(denied.status, 401);
    assert.equal(resolutions, 0, 'unauthenticated requests must not resolve a host path');

    const missing = await route.GET(new Request('http://localhost/api/agent/download?path=missing', { headers: { 'x-trusted': 'yes' } }));
    assert.equal(missing.status, 404);

    const response = await route.GET(new Request('http://localhost/api/agent/download?path=' + encodeURIComponent(target), { headers: { 'x-trusted': 'yes' } }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-length'), String(bytes.length));
    assert.match(response.headers.get('content-disposition'), /filename="installer\.exe"/u);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
