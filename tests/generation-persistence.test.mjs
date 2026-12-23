import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { createTsRequire } from './ts-require.mjs';

test('rejects a provider URL when the storage adapter did not archive the image', async () => {
  const root = process.cwd();
  const generationLogPath = path.resolve(root, 'lib/generation-log');
  const imageStoragePath = path.resolve(root, 'lib/image-storage');
  const logs = [];
  const providerUrl = 'https://provider.example/result.png?signature=private';
  const load = createTsRequire(root, {
    [generationLogPath]: {
      appendGenerationLog: async (log) => logs.push(log),
      finishGenerationLog: async (_id, patch) => logs.push(patch),
    },
    [imageStoragePath]: {
      persistGeneratedImages: async () => ({
        images: [{ url: providerUrl }],
        path: '/images',
        remoteFallbacks: [{ index: 0, url: providerUrl, error: 'download failed: provider.example (ECONNRESET)' }],
      }),
    },
  });
  const persistence = load('./lib/generation-persistence');

  await assert.rejects(() => persistence.persistGenerationResult({
    images: [{ url: providerUrl }],
    startedAt: 100,
    providerFinishedAt: 200,
    log: { mode: 'generate', taskKind: 'media', prompt: 'test' },
  }), /未归档的服务商地址/);

  assert.equal(logs[0].status, 'error');
  assert.deepEqual(logs[0].imageUrls, []);
  assert.match(logs[0].storageError, /未归档的服务商地址/);
  assert.doesNotMatch(JSON.stringify(logs[0]), /signature=private/);
});

test('does not expose a temporary provider URL when local persistence throws', async () => {
  const root = process.cwd();
  const generationLogPath = path.resolve(root, 'lib/generation-log');
  const imageStoragePath = path.resolve(root, 'lib/image-storage');
  const logs = [];
  const load = createTsRequire(root, {
    [generationLogPath]: {
      appendGenerationLog: async (log) => logs.push(log),
      finishGenerationLog: async (_id, patch) => logs.push(patch),
    },
    [imageStoragePath]: {
      persistGeneratedImages: async () => { throw new Error('磁盘不可写'); },
    },
  });
  const persistence = load('./lib/generation-persistence');
  const providerUrl = 'https://provider.example/result.png?signature=temporary';
  await assert.rejects(() => persistence.persistGenerationResult({
    images: [{ url: providerUrl }],
    startedAt: 100,
    providerFinishedAt: 200,
    log: { mode: 'generate', taskKind: 'media', prompt: 'test' },
  }), /磁盘不可写/);

  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 'error');
  assert.deepEqual(logs[0].imageUrls, []);
  assert.match(logs[0].storageError, /磁盘不可写/);
  assert.doesNotMatch(JSON.stringify(logs[0]), /signature=temporary/);
});
