import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-search-config-'));
const previousDataDir = process.env.SANMAO_DATA_DIR;
const previousMasterKey = process.env.SANMAO_MASTER_KEY;
process.env.SANMAO_DATA_DIR = dataDir;
delete process.env.SANMAO_MASTER_KEY;

let persistedState;
const repository = {
  async read() {
    return persistedState ? structuredClone(persistedState) : null;
  },
  async write(value) {
    persistedState = structuredClone(value);
  },
};

const load = createTsRequire(process.cwd(), {
  './repositories/server-provider-repository': { providerStateRepository: repository },
});
const store = load('./lib/store');

test.after(async () => {
  if (previousDataDir === undefined) delete process.env.SANMAO_DATA_DIR;
  else process.env.SANMAO_DATA_DIR = previousDataDir;
  if (previousMasterKey === undefined) delete process.env.SANMAO_MASTER_KEY;
  else process.env.SANMAO_MASTER_KEY = previousMasterKey;
  await rm(dataDir, { recursive: true, force: true });
});

function emptyState(schemaVersion = 4) {
  return {
    schemaVersion,
    providers: [],
    models: [],
    settings: {
      agentModelId: null,
      intentClassifierModelId: null,
      defaultImageModelId: null,
      defaultVideoModelId: null,
      defaultProviderId: null,
      imageStoragePath: '',
      videoStoragePath: '',
    },
    upscaleConnections: [],
  };
}

test('migrates a legacy AnySearch slot instead of dropping it', async () => {
  const encryptedApiKey = await store.encryptSecret('legacy-anysearch-test-key');
  persistedState = {
    ...emptyState(3),
    webSearch: { provider: 'anysearch', encryptedApiKey },
  };

  assert.deepEqual(await store.getWebSearchApiConfig('anysearch'), {
    provider: 'anysearch',
    apiKey: 'legacy-anysearch-test-key',
  });
  assert.equal(persistedState.schemaVersion, 4);
  assert.equal(Object.hasOwn(persistedState, 'webSearch'), false);
  assert.ok(persistedState.webSearchConfigs.anysearch.encryptedApiKey);
});

test('opening settings cannot silently downgrade a future provider schema', async () => {
  persistedState = emptyState(5);
  await assert.rejects(store.getPublicState(), /高于当前程序支持的版本/);
  assert.deepEqual(persistedState, emptyState(5));
});

test('keeps AnySearch and Qianfan independent for save, status, and clear', async () => {
  persistedState = emptyState();
  await store.setWebSearchApiConfig('anysearch', 'stored-anysearch-test-key');
  await store.setWebSearchApiConfig('baidu-qianfan', 'bce-v3/ALTAK-test/abcdef0123456789');

  assert.equal((await store.getWebSearchApiConfig('anysearch'))?.apiKey, 'stored-anysearch-test-key');
  assert.equal((await store.getWebSearchApiConfig('baidu-qianfan'))?.apiKey, 'bce-v3/ALTAK-test/abcdef0123456789');
  const configured = await store.getPublicState();
  assert.equal(configured.settings.webSearchAnySearchConfigured, true);
  assert.equal(configured.settings.webSearchQianfanConfigured, true);
  assert.equal(configured.settings.webSearchAnySearchStoredConfigured, true);
  assert.equal(configured.settings.webSearchQianfanStoredConfigured, true);

  await store.clearWebSearchApiConfig('anysearch');
  assert.equal(await store.getWebSearchApiConfig('anysearch'), null);
  assert.equal((await store.getWebSearchApiConfig('baidu-qianfan'))?.apiKey, 'bce-v3/ALTAK-test/abcdef0123456789');
  const afterClear = await store.getPublicState();
  assert.equal(afterClear.settings.webSearchAnySearchConfigured, false);
  assert.equal(afterClear.settings.webSearchQianfanConfigured, true);
  assert.equal(afterClear.settings.webSearchQianfanStoredConfigured, true);
});
