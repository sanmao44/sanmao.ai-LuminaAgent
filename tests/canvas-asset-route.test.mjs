import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

function routeOverrides(home, state) {
  return {
    'node:os': { ...os, homedir: () => home },
    '@/lib/store': { getPublicState: async () => state },
    '@/lib/auth': { isTrustedAppRequest: () => true },
    '@/lib/runtime-operation': {
      RuntimeDrainingError: class RuntimeDrainingError extends Error {},
      beginRuntimeRequest: async () => async () => {},
    },
    '@/lib/media-library': { ensureMediaLibrary: async () => undefined },
  };
}

test('canvas upload registers its exact write root and remains readable after a checkout change', async () => {
  const fixture = await mkdtemp(path.join(os.tmpdir(), 'sanmao-canvas-asset-route-'));
  const workspace = process.cwd();
  const firstCheckout = path.join(fixture, 'checkout-a');
  const nextCheckout = path.join(fixture, 'checkout-b');
  const home = path.join(fixture, 'home');
  const customImages = path.join(firstCheckout, '.data', 'media', 'images');
  const environmentKeys = [
    'SANMAO_DATA_DIR',
    'SANMAO_MEDIA_ROOT',
    'SANMAO_IMAGE_STORAGE_PATH',
    'SANMAO_INSTALL_MODE',
    'SANMAO_INSTALLED',
    'SANMAO_DATA_MODE',
    'SANMAO_PORTABLE',
  ];
  const previousEnvironment = new Map(environmentKeys.map((key) => [key, process.env[key]]));
  const state = { settings: { imageStoragePath: customImages } };

  try {
    await Promise.all([mkdir(firstCheckout, { recursive: true }), mkdir(nextCheckout, { recursive: true }), mkdir(home, { recursive: true })]);
    for (const key of environmentKeys) delete process.env[key];
    process.chdir(firstCheckout);

    const uploadRoute = createTsRequire(workspace, routeOverrides(home, state))('./app/api/canvas/assets/route');
    const uploadResponse = await uploadRoute.POST(new Request('http://localhost/api/canvas/assets', {
      method: 'POST',
      headers: { 'content-type': 'image/png', 'x-file-name': encodeURIComponent('剪贴板图片.png') },
      body: png,
    }));
    assert.equal(uploadResponse.status, 200);
    const uploaded = await uploadResponse.json();
    assert.equal(uploaded.name, '剪贴板图片.png');
    assert.equal(uploaded.storageKey.startsWith('images/canvas-'), true);
    const uploadedFilename = uploaded.storageKey.slice('images/'.length);
    const uploadedPath = path.join(customImages, uploadedFilename);
    await assert.doesNotReject(readFile(uploadedPath), 'the upload must be committed to the selected root before returning');

    process.chdir(nextCheckout);
    state.settings.imageStoragePath = '';
    const restartedFileRoute = createTsRequire(workspace, routeOverrides(home, state))('./app/api/storage/file/route');
    const fileResponse = await restartedFileRoute.GET(new Request(`http://localhost${uploaded.url}`));
    assert.equal(fileResponse.status, 200);
    assert.deepEqual(Buffer.from(await fileResponse.arrayBuffer()), png);
    assert.deepEqual(await readFile(path.join(customImages, uploaded.storageKey.slice('images/'.length))), png);
  } finally {
    process.chdir(workspace);
    for (const [key, value] of previousEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(fixture, { recursive: true, force: true });
  }
});