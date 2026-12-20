import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const root = process.cwd();
const provider = { platform: '65535', baseUrl: 'https://api2.65535.space/v1', apiKey: 'fixture' };
const model = { id: 'banana-model', rawId: 'gemini-nano-banana-3' };
const image = { url: 'https://cdn.example.test/layer.png', providerTaskMetadata: { costUsd: 0.08, imageSizeTier: '2K', size: '2048x2048', expiresAt: '2026-12-20T12:00:00Z' } };

function createHarness(overrides = {}) {
  let log = {
    id: 'local-log', createdAt: new Date(Date.now() - 1000).toISOString(),
    status: 'pending', mode: 'generate', providerPlatform: '65535', providerTaskId: 'provider-task',
    modelId: model.id, imageTask: 'RASTER_LAYERING', prompt: 'fixture',
    ...(overrides.log || {}),
  };
  const writes = [];
  const calls = { query: [], persist: [] };
  const fakeProviderModule = {
    imageDownloadAuth: () => ({ providerName: '65535' }),
    is65535Provider: (value) => value?.platform === '65535',
    query65535ImageTask: async (...args) => { calls.query.push(args); if (overrides.queryError) throw overrides.queryError; return overrides.queryResult || { status: 'pending', message: 'still working' }; },
  };
  const fakeLogModule = {
    findGenerationLog: async (id) => id === log.id ? log : undefined,
    finishGenerationLog: async (id, patch) => { writes.push({ id, patch }); log = { ...log, ...patch }; },
  };
  const fakeStoreModule = {
    getRuntimeImageModelForCapability: async () => overrides.runtimeResult === null ? null : ({ model, provider: { ...(overrides.runtimeProvider || provider), imageStoragePath: '/images' } }),
  };
  const fakePersistenceModule = {
    persistGenerationResult: async (options) => {
      calls.persist.push(options);
      if (overrides.persistError) throw overrides.persistError;
      return { images: options.images, path: '/images', remoteFallbacks: [] };
    },
  };
  const fakeLayerResultsModule = {
    compose65535LayeredImage: async (images, task) => ({
      ...images[0],
      url: 'data:image/png;base64,composite-preview',
      layerSet: {
        task,
        width: 2048,
        height: 2048,
        layers: images.map((layer, index) => ({ id: `layer-${index + 1}`, name: index ? `前景 ${index}` : '背景', url: layer.url, mimeType: 'image/png' })),
      },
    }),
  };
  const load = createTsRequire(root, {
    '@/lib/providers': fakeProviderModule,
    '@/lib/store': fakeStoreModule,
    '@/lib/generation-log': fakeLogModule,
    '@/lib/generation-persistence': fakePersistenceModule,
    '@/lib/65535-image-layer-results': fakeLayerResultsModule,
  });
  const application = load('./apps/api/accepted-65535-image-task-recovery-composition');
  return { application, calls, writes, readLog: () => log };
}

test('accepted 65535 layering task can be polled once and remains pending without resubmission', async () => {
  const harness = createHarness();
  const result = await harness.application.recoverAccepted65535ImageTask({ logId: 'local-log' });

  assert.equal(result.status, 'pending');
  assert.match(result.message, /still working/);
  assert.equal(harness.calls.query.length, 1);
  assert.equal(harness.calls.query[0][1], 'provider-task');
  assert.deepEqual(harness.calls.query[0][2], { allowSvgOutput: false, signal: undefined });
  assert.equal(harness.calls.persist.length, 0);
  assert.equal(harness.readLog().status, 'pending');
  assert.equal(harness.readLog().errorCode, 'provider_result_pending');
});

test('completed accepted task persists every result and writes provider metadata into the original log', async () => {
  const harness = createHarness({ queryResult: { status: 'success', images: [image, { url: 'https://cdn.example.test/layer-2.png' }] } });
  const result = await harness.application.recoverAccepted65535ImageTask({ logId: 'local-log' });

  assert.equal(result.status, 'success');
  assert.equal(harness.calls.query[0][2].allowSvgOutput, false);
  assert.equal(harness.calls.persist.length, 1);
  assert.equal(harness.calls.persist[0].logId, 'local-log');
  assert.equal(harness.calls.persist[0].images.length, 1);
  assert.equal(harness.calls.persist[0].images[0].layerSet.layers.length, 2);
  assert.deepEqual(harness.writes.at(-1).patch, {
    error: '', errorCode: '',
    costUsd: 0.08, imageSizeTier: '2K', resolution: '2K', outputSize: '2048x2048', imageExpiresAt: '2026-12-20T12:00:00Z',
  });
  assert.equal(result.log.status, 'success');
  assert.equal(result.log.imageUrls.length, 1);
  assert.equal(result.log.imageLayerSets[0].layers.length, 2);
});

test('a provider task ID copied from a confirmed 65535 result recovers a failed layering log into one composite result', async () => {
  const providerTaskId = 'img_46ecde537502e9d0bb6f71c421fb1e65';
  const layers = Array.from({ length: 6 }, (_, index) => ({ url: 'https://cdn.example.test/layer-' + index + '.png' }));
  const harness = createHarness({
    log: { status: 'error', providerTaskId: undefined, imageUrls: [] },
    queryResult: { status: 'success', images: layers },
  });
  const result = await harness.application.recoverAccepted65535ImageTask({ logId: 'local-log', providerTaskId });

  assert.equal(result.status, 'success');
  assert.equal(harness.calls.query.length, 1);
  assert.equal(harness.calls.query[0][1], providerTaskId);
  assert.equal(harness.calls.persist.length, 1);
  assert.equal(harness.calls.persist[0].images.length, 1);
  assert.equal(harness.calls.persist[0].images[0].layerSet.layers.length, 6);
  assert.equal(result.log.imageCount, 1);
  assert.equal(result.log.imageUrls.length, 1);
  assert.equal(result.log.imageLayerSets[0].layers.length, 6);
  assert.deepEqual(harness.writes.at(-1).patch, {
    providerTaskId, error: '', errorCode: '',
  });
});

test('invalid, unrelated and stale-unconfirmed logs are gated to prevent blind task lookups', async () => {
  const invalid = createHarness();
  assert.equal((await invalid.application.recoverAccepted65535ImageTask({ logId: '../other' })).status, 'error');
  assert.equal(invalid.calls.query.length, 0);

  const unrelated = createHarness();
  unrelated.readLog().providerPlatform = 'custom';
  const unavailable = await unrelated.application.recoverAccepted65535ImageTask({ logId: 'local-log' });
  assert.equal(unavailable.status, 'error');
  assert.equal(unrelated.calls.query.length, 0);

  const stale = createHarness();
  stale.readLog().status = 'error';
  stale.readLog().errorCode = 'provider_result_unconfirmed';
  const recovered = await stale.application.recoverAccepted65535ImageTask({ logId: 'local-log' });
  assert.equal(recovered.status, 'pending');
  assert.equal(stale.calls.query.length, 1);
});

test('provider readback failures remain pending and can be retried without resubmitting generation', async () => {
  const harness = createHarness({ queryError: new Error('temporary provider timeout') });
  const result = await harness.application.recoverAccepted65535ImageTask({ logId: 'local-log' });

  assert.equal(result.status, 'pending');
  assert.match(result.message, /temporary provider timeout/u);
  assert.equal(harness.calls.query.length, 1);
  assert.equal(harness.calls.persist.length, 0);
  assert.equal(harness.readLog().status, 'pending');
});

test('missing original provider configuration is explicit and never polls another provider', async () => {
  const harness = createHarness({ runtimeResult: null });
  const result = await harness.application.recoverAccepted65535ImageTask({ logId: 'local-log' });

  assert.equal(result.status, 'error');
  assert.match(result.message, /找不到原 65535 接口配置/u);
  assert.equal(harness.calls.query.length, 0);
  assert.equal(harness.calls.persist.length, 0);
  assert.equal(harness.writes.length, 0);
});

test('local save failure keeps the accepted task recoverable and records the actual cause', async () => {
  const harness = createHarness({
    queryResult: { status: 'success', images: [image] },
    persistError: new Error('disk is full'),
  });
  const result = await harness.application.recoverAccepted65535ImageTask({ logId: 'local-log' });

  assert.equal(result.status, 'pending');
  assert.match(result.message, /本地保存失败.*disk is full/u);
  assert.equal(harness.calls.query.length, 1);
  assert.equal(harness.calls.persist.length, 1);
  assert.equal(harness.readLog().status, 'pending');
  assert.equal(harness.readLog().errorCode, 'provider_result_pending');
});
