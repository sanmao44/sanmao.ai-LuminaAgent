import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-store-deepseek-vision-'));
const previousDataDir = process.env.SANMAO_DATA_DIR;
process.env.SANMAO_DATA_DIR = dataDir;

let persistedState;
const repository = {
  async read() { return persistedState ? structuredClone(persistedState) : null; },
  async write(state) { persistedState = structuredClone(state); },
};
const store = createTsRequire(process.cwd(), {
  './repositories/server-provider-repository': { providerStateRepository: repository },
})('./lib/store');

test.after(async () => {
  if (previousDataDir === undefined) delete process.env.SANMAO_DATA_DIR;
  else process.env.SANMAO_DATA_DIR = previousDataDir;
  await rm(dataDir, { recursive: true, force: true });
});

function model(id, rawId, source = 'discovered', providerId = 'deepseek') {
  return {
    id, rawId, source, providerId, providerName: providerId, displayName: rawId,
    kind: 'chat', enabled: true, published: true, capabilities: ['chat', 'vision'],
  };
}

async function seedState(models) {
  const encryptedApiKey = await store.encryptSecret('test-key');
  persistedState = {
    schemaVersion: 3,
    providers: ['deepseek', 'custom'].map((platform) => ({
      id: platform, name: platform, type: 'openai-compatible', platform,
      modelLibraryEnabled: true, baseUrl: 'https://provider.example/v1',
      encryptedApiKey, status: 'healthy',
    })),
    models, settings: {}, upscaleConnections: [],
  };
}

test('official DeepSeek Pro is text-only while Flash aliases retain vision', () => {
  for (const rawId of ['deepseek-v4-pro', 'provider/DeepSeek-V4-Pro']) {
    const inferred = store.inferModel(rawId, 'deepseek');
    assert.equal(inferred.kind, 'chat');
    assert.ok(inferred.capabilities.includes('chat'));
    assert.equal(inferred.capabilities.includes('vision'), false, rawId);
  }
  for (const rawId of ['deepseek-flash', 'deepseek-v4-flash', 'provider/deepseek-v4.1-flash']) {
    const inferred = store.inferModel(rawId, 'deepseek');
    assert.ok(inferred.capabilities.includes('vision'), rawId);
    assert.ok(inferred.capabilities.includes('web-search'), rawId);
    assert.equal(inferred.nativeSearchProtocol, 'deepseek-tools', rawId);
  }
  assert.ok(store.inferModel('deepseek-v4-pro', 'custom').capabilities.includes('vision'));
  assert.equal(store.inferModel('deepseek-v4.1-flash', 'custom').capabilities.includes('web-search'), false);
});

test('65535 DeepSeek V4 Flash models expose native search through a custom provider host', async () => {
  await seedState([model('65535-flash', 'deepseek-v4.1-flash', 'discovered', 'custom')]);
  persistedState.providers = persistedState.providers.map((provider) => provider.id === 'custom'
    ? { ...provider, name: '65535-deepseek', baseUrl: 'https://api2.65535.space/v1' }
    : provider);

  const state = await store.getPublicState();
  const flash = state.models.find((candidate) => candidate.id === '65535-flash');
  assert.ok(flash.capabilities.includes('web-search'));
  assert.equal(flash.nativeSearchProtocol, 'deepseek-tools');
  assert.equal(flash.nativeSearchDetection, 'provider');
  assert.ok(persistedState.models.find((candidate) => candidate.id === '65535-flash').capabilities.includes('web-search'));
});

test('public state repairs persisted Pro vision flags for discovered and manual models only on the official provider', async () => {
  await seedState([
    model('pro-discovered', 'deepseek-v4-pro'),
    model('pro-manual', 'provider/deepseek-v4-pro', 'manual'),
    model('flash', 'deepseek-v4-flash'),
    model('gateway-pro', 'deepseek-v4-pro', 'discovered', 'custom'),
  ]);

  const state = await store.getPublicState();
  for (const id of ['pro-discovered', 'pro-manual']) {
    assert.equal(state.models.find((candidate) => candidate.id === id).capabilities.includes('vision'), false, id);
    assert.equal(persistedState.models.find((candidate) => candidate.id === id).capabilities.includes('vision'), false, `${id} persisted`);
  }
  for (const id of ['flash', 'gateway-pro']) {
    assert.ok(state.models.find((candidate) => candidate.id === id).capabilities.includes('vision'), id);
  }
});

test('runtime candidates use repaired Pro capabilities without dropping text chat availability', async () => {
  await seedState([model('pro', 'deepseek-v4-pro'), model('flash', 'deepseek-flash')]);

  const pro = await store.getRuntimeModel('pro', 'chat');
  const flash = await store.getRuntimeModel('flash', 'chat');
  assert.equal(pro.model.id, 'pro');
  assert.equal(pro.model.capabilities.includes('vision'), false);
  assert.ok(flash.model.capabilities.includes('vision'));
  assert.equal((await store.getRuntimeVisionModel('auto')).model.id, 'flash');
  assert.equal((await store.getRuntimeVisionModel('pro')).model.id, 'pro');
});
