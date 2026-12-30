import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const paths = load('./lib/data-paths');
const manifest = load('./lib/data-manifest');

test('data profiles preserve development defaults and support explicit modes', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-data-profile-'));
  try {
    assert.equal(paths.resolveDataProfile(root, {}).mode, 'development');
    assert.equal(paths.resolveDataProfile(root, {}).dataDir, path.join(root, '.data'));
    assert.equal(paths.resolveDataProfile(root, { SANMAO_PORTABLE: '1' }).mode, 'portable');
    assert.equal(paths.resolveDataProfile(root, { SANMAO_PORTABLE: '1' }).dataDir, path.join(root, 'data'));
    const installedProfile = paths.resolveDataProfile(root, {
      SANMAO_INSTALL_MODE: 'installed',
      LOCALAPPDATA: path.join(root, 'LocalAppData'),
      XDG_DATA_HOME: path.join(root, 'xdg-data'),
    });
    const installedDataDir = path.join(root, process.platform === 'win32' ? 'LocalAppData' : 'xdg-data', 'SANMAO.AI');
    assert.equal(installedProfile.mode, 'installed');
    assert.equal(installedProfile.dataDir, installedDataDir);
    assert.equal(installedProfile.providerConfigDir, installedDataDir);
    assert.equal(installedProfile.override, false);
    assert.equal(paths.resolveDataProfile(root, { SANMAO_DATA_DIR: 'custom-data', SANMAO_INSTALL_MODE: 'installed' }).mode, 'custom');
    assert.equal(paths.resolveDataProfile(root, { SANMAO_DATA_DIR: 'custom-data', SANMAO_INSTALL_MODE: 'installed' }).dataDir, path.join(root, 'custom-data'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('installed data follows XDG_DATA_HOME on Unix', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-installed-profile-'));
  const configuredDataHome = path.join(root, 'xdg-data');
  try {
    const profile = paths.resolveDataProfile(root, {
      SANMAO_INSTALL_MODE: 'installed',
      XDG_DATA_HOME: configuredDataHome,
    });
    if (process.platform === 'win32') {
      assert.notEqual(profile.dataDir, path.join(configuredDataHome, 'SANMAO.AI'));
    } else {
      assert.equal(profile.dataDir, path.join(configuredDataHome, 'SANMAO.AI'));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('initial manifest starts unknown components at legacy versions', () => {
  const value = manifest.initialDataManifest('development', '2026-09-23T00:00:00.000Z');
  assert.equal(value.activeGeneration, 'legacy');
  assert.equal(value.components.workspace, 0);
  assert.equal(value.components.indexedDb, 0);
  assert.equal(value.components.canvas, 'legacy');
  assert.equal(manifest.validateDataManifest(value).format, 'sanmao-local-data');
});

test('manifest detection adopts native versions already on disk', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-data-detect-'));
  try {
    const dataDir = path.join(root, '.data');
    const providerConfigDir = path.join(root, 'provider');
    await mkdir(dataDir, { recursive: true });
    await mkdir(providerConfigDir, { recursive: true });
    await writeFile(path.join(dataDir, 'workspace.json'), JSON.stringify({ schemaVersion: 1 }));
    await writeFile(path.join(dataDir, 'media-roots.json'), JSON.stringify({ version: 1, roots: {} }));
    await writeFile(path.join(providerConfigDir, 'state.json'), JSON.stringify({ schemaVersion: 3 }));
    const detected = await manifest.detectDataComponentVersions({ dataDir, providerConfigDir });
    assert.equal(detected.workspace, 1);
    assert.equal(detected.providerConfig, 3);
    assert.equal(detected.mediaRoots, 1);
    assert.equal(detected.backupArchive, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('workspace GET and PUT accept native provider v4 even with a stale v3 manifest', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-workspace-provider-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const profile = paths.resolveDataProfile(root, { SANMAO_DATA_DIR: root, SANMAO_PROVIDER_CONFIG_DIR: 'providers' });
  await mkdir(profile.providerConfigDir);
  const statePath = path.join(profile.providerConfigDir, 'state.json');
  const state = JSON.stringify({ schemaVersion: 4, providers: [], models: [], settings: {}, upscaleConnections: [] });
  await writeFile(statePath, state);
  await manifest.writeDataManifest(profile, manifest.initialDataManifest('custom', undefined, { workspace: 1, providerConfig: 3 }));
  const workspace = {
    schemaVersion: 1, revision: 9, updatedAt: 123, clientId: 'host',
    canvas: { projects: [{ id: 'shared' }], documents: { shared: { nodes: [{ id: 'first' }] } }, ui: {} },
    gallery: [], chatSessions: [], assetIndex: [], assetCollections: [], preferences: {},
  };
  await writeFile(path.join(root, 'workspace.json'), JSON.stringify(workspace));
  const local = createTsRequire(process.cwd(), {
    './data-paths': { resolveDataProfile: () => profile },
    '../data-paths': { resolveLocalDataDir: () => root },
    '@/lib/auth': { isTrustedAppRequest: () => true },
    '@/lib/media-library': { ensureMediaLibrary: async () => {} },
  });
  const route = local('./app/api/workspace/route');
  const url = 'http://lan.test/api/workspace';
  const result = await route.GET(new Request(url));
  assert.equal(result.status, 200);
  assert.deepEqual((await result.json()).workspace, workspace);
  const update = await route.PUT(new Request(url, {
    method: 'PUT', body: JSON.stringify({ workspace, expectedRevision: 9 }),
  }));
  assert.equal(update.status, 200);
  assert.equal((await update.json()).revision, 10);
  assert.equal(await readFile(statePath, 'utf8'), state, 'already upgraded settings are not rewritten');
  assert.equal((await local('./lib/data-foundation').ensureDataFoundation()).manifest.components.providerConfig, 4);
});

test('startup migrates a v3 file without overwriting a newer search slot or touching unrelated settings', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-provider-v3-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const profile = paths.resolveDataProfile(root, { SANMAO_DATA_DIR: root });
  const state = {
    schemaVersion: 3, providers: [{ id: 'existing' }], models: [], settings: { agentModelId: 'custom' },
    upscaleConnections: [{ provider: 'tencent-ci' }],
    webSearchConfigs: { anysearch: { encryptedApiKey: 'current-ciphertext' } },
  };
  const statePath = path.join(root, 'state.json');
  await writeFile(statePath, JSON.stringify({ ...state, webSearch: { provider: 'anysearch', encryptedApiKey: 'old-ciphertext' } }));
  const start = () => createTsRequire(process.cwd(), {
    './data-paths': { resolveDataProfile: () => profile },
  })('./lib/data-foundation').ensureDataFoundation();
  assert.equal((await start()).migration.provider.migrated, true);
  assert.equal((await manifest.readDataManifest(root)).components.providerConfig, 4);
  assert.deepEqual(JSON.parse(await readFile(statePath, 'utf8')), { ...state, schemaVersion: 4 });
  assert.equal((await start()).migration.provider.migrated, false);
});

test('manifest rejects unknown profile modes instead of silently accepting corrupted metadata', () => {
  assert.throws(() => manifest.validateDataManifest({
    format: 'sanmao-local-data',
    manifestVersion: 1,
    profileMode: 'future-mode',
    components: {},
    activeGeneration: 'legacy',
    updatedAt: '2026-09-23T00:00:00.000Z',
  }), /manifest/);
});

test('manifest rejects known components from a newer application', () => {
  const value = manifest.initialDataManifest('development');
  assert.throws(() => manifest.assertSupportedDataManifest({
    ...value,
    components: { ...value.components, indexedDb: 99 },
  }), /高于当前程序支持的版本/);
  assert.throws(() => manifest.assertSupportedDataManifest({
    ...value,
    components: { ...value.components, canvas: 'sanmao-canvas-99' },
  }), /高于当前程序支持的版本/);
});
