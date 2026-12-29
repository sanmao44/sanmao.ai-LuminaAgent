import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const password = 'backup-mcp-test-password';
const mcpEntry = 'server/mcp/servers.json';
const sourceMcp = { version: 1, servers: [
  { id: 'remote', url: 'https://example.invalid/mcp', headers: { Authorization: 'Bearer fixture-header-secret' } },
  { id: 'local', transport: 'stdio', env: { MCP_TOKEN: 'fixture-env-secret' } },
] };
const deviceMcp = { version: 1, servers: [{ id: 'device', headers: { Authorization: 'Bearer device-only-secret' } }] };
const state = { schemaVersion: 3, providers: [], models: [], settings: {} };
const client = { gallery: [], chatSessions: [] };

async function fixture(t, backend) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-backup-mcp-'));
  const env = {
    SANMAO_DATA_DIR: root,
    SANMAO_PROVIDER_CONFIG_DIR: root,
    SANMAO_IMAGE_STORAGE_PATH: path.join(root, 'images'),
    SANMAO_VIDEO_STORAGE_PATH: path.join(root, 'videos'),
    SANMAO_AUDIO_STORAGE_PATH: path.join(root, 'audio'),
    SANMAO_MEDIA_ROOT: path.join(root, 'media-root'),
    SANMAO_MASTER_KEY: undefined,
    SANMAO_SNAPSHOT_MIN_FREE_BYTES: '0',
  };
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  t.after(async () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  });
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  let protectionPoints = 0;
  const baseLoad = createTsRequire(process.cwd());
  const legacyMediaRoots = { image: path.join(root, 'legacy-media', 'images'), video: path.join(root, 'legacy-media', 'videos'), audio: path.join(root, 'legacy-media', 'audio') };
  const isolatedMediaPaths = { ...baseLoad('./lib/media-paths'), knownMediaRoots: (kind) => [legacyMediaRoots[kind]] };
  const mediaPathsModule = path.resolve(process.cwd(), 'lib/media-paths');
  const isolatedRoots = (kind, directory) => (configuredPath, cwd = process.cwd()) => [path.resolve(cwd, configuredPath?.trim() || path.join(root, directory)), legacyMediaRoots[kind]];
  const isolatedImageStorage = { ...baseLoad('./lib/image-storage'), getStorageRoots: isolatedRoots('image', 'images') };
  const isolatedVideoStorage = { ...baseLoad('./lib/video-storage'), getVideoStorageRoots: isolatedRoots('video', 'videos') };
  const isolatedAudioStorage = { ...baseLoad('./lib/audio-storage'), getAudioStorageRoots: isolatedRoots('audio', 'audio') };
  const load = createTsRequire(process.cwd(), {
    // The test checks portable archives, not user-level media registries or snapshots.
    '@/lib/media-paths': isolatedMediaPaths,
    [mediaPathsModule]: isolatedMediaPaths,
    '@/lib/image-storage': isolatedImageStorage,
    '@/lib/video-storage': isolatedVideoStorage,
    '@/lib/audio-storage': isolatedAudioStorage,
    '@/lib/local-snapshots': { SNAPSHOT_DURABLE_FILES: ['video-tasks.json'], createLocalSnapshotUnderLock: async () => { protectionPoints += 1; } },
  });
  const sqlite = load('./lib/database/sqlite');
  if (backend === 'sqlite') {
    const db = sqlite.openSqliteDatabase(sqlite.sqliteDatabasePath(root));
    try {
      db.exec("INSERT INTO sanmao_meta VALUES ('schemaVersion', '1'), ('canonical', 'sqlite')");
      sqlite.replaceSqliteDomain(db, 'provider-config', [{ key: 'primary', value: state }], false);
    } finally { db.close(); }
    await writeFile(sqlite.sqliteMarkerPath(root), JSON.stringify({
      format: 'sanmao-sqlite-database', version: 1, schemaVersion: 1,
      migrationId: 'mcp-backup-test', activatedAt: '2026-12-12',
      databasePath: sqlite.sqliteDatabasePath(root), rollbackPath: path.join(root, 'rollback'), legacyRoots: [root],
    }));
  } else {
    await writeFile(path.join(root, 'state.json'), JSON.stringify(state));
  }
  const mcpPath = path.join(root, 'mcp', 'servers.json');
  const setMcp = async (value) => {
    if (backend === 'sqlite') {
      if (value === null) sqlite.deleteSqliteRecord('mcp', 'primary', root);
      else sqlite.writeSqliteRecord('mcp', 'primary', value, root);
    } else if (value === null) {
      await rm(mcpPath, { force: true });
    } else {
      await mkdir(path.dirname(mcpPath), { recursive: true });
      await writeFile(mcpPath, JSON.stringify(value));
    }
  };
  const getMcp = async () => {
    if (backend === 'sqlite') return sqlite.readSqliteRecord('mcp', 'primary', root);
    try { return JSON.parse(await readFile(mcpPath, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  };
  const setState = async (value) => {
    if (backend === 'sqlite') sqlite.writeSqliteRecord('provider-config', 'primary', value, root);
    else await writeFile(path.join(root, 'state.json'), JSON.stringify(value));
  };
  const getState = async () => {
    if (backend === 'sqlite') return sqlite.readSqliteRecord('provider-config', 'primary', root);
    return JSON.parse(await readFile(path.join(root, 'state.json'), 'utf8'));
  };
  return { root, load, setMcp, getMcp, setState, getState, legacyMediaRoots, protectionPoints: () => protectionPoints, service: load('./lib/backup-application-service') };
}

async function exportedArchive(t, f, mode, transport) {
  if (transport === 'buffer') return (await f.service.createBackupExport(client, password, mode)).encrypted;
  const result = await f.service.createBackupExportFile(client, password, mode);
  t.after(() => rm(result.cleanupPath, { recursive: true, force: true }));
  return readFile(result.filePath);
}

async function restore(f, encrypted, transport) {
  if (transport === 'buffer') return f.service.restoreBackupArchive(encrypted, password);
  const upload = path.join(f.root, 'upload.sanmao-backup');
  await writeFile(upload, encrypted);
  return f.service.restoreBackupArchiveFile(upload, password, encrypted.length);
}

test('portable backup includes active media roots and excludes registered legacy roots', async (t) => {
  const f = await fixture(t, 'json');
  const activeImage = path.join(f.root, 'images', 'active.png');
  const legacyImage = path.join(f.legacyMediaRoots.image, 'legacy.png');
  await mkdir(path.dirname(activeImage), { recursive: true });
  await mkdir(path.dirname(legacyImage), { recursive: true });
  await writeFile(activeImage, Buffer.from('active image'));
  await writeFile(path.join(f.root, 'images', 'active.avif'), Buffer.from('active AVIF image'));
  await writeFile(legacyImage, Buffer.from('legacy image'));
  const encrypted = await exportedArchive(t, f, 'content', 'buffer');
  const archive = f.load('./lib/backup-archive');
  const crypto = f.load('./lib/backup-crypto');
  const entries = archive.extractBackupArchive(crypto.decryptBackupPayload(encrypted, password));
  assert.equal(entries.some((entry) => entry.name === 'images/active.png'), true);
  assert.equal(entries.some((entry) => entry.name === 'images/active.avif'), true);
  assert.equal(entries.some((entry) => entry.name === 'images/legacy.png'), false);
});
for (const backend of ['json', 'sqlite']) {
  for (const transport of ['buffer', 'file']) {
    test(`${backend}/${transport}: content export omits MCP secrets and restore preserves device MCP`, async (t) => {
      const f = await fixture(t, backend);
      await f.setMcp(sourceMcp);
      const encrypted = await exportedArchive(t, f, 'content', transport);
      const crypto = f.load('./lib/backup-crypto');
      const archive = f.load('./lib/backup-archive');
      const entries = archive.extractBackupArchive(crypto.decryptBackupPayload(encrypted, password));
      const manifest = JSON.parse(entries.find((entry) => entry.name === 'manifest.json').data);
      assert.equal(manifest.includesMcpConfig, false);
      assert.equal(manifest.includesSecrets, false);
      assert.equal(entries.some((entry) => entry.name === mcpEntry), false);
      assert.equal(manifest.files.some((entry) => entry.name === mcpEntry), false);
      for (const secret of ['fixture-header-secret', 'fixture-env-secret']) {
        assert.equal(entries.some((entry) => entry.data.includes(secret)), false);
      }
      assert.deepEqual(await f.getMcp(), sourceMcp, 'export must not mutate the source configuration');
      await f.setMcp(deviceMcp);
      await restore(f, encrypted, transport);
      assert.deepEqual(await f.getMcp(), deviceMcp);
    });

    test(`${backend}/${transport}: complete backup retains and restores explicit MCP credentials`, async (t) => {
      const f = await fixture(t, backend);
      await f.setMcp(sourceMcp);
      const encrypted = await exportedArchive(t, f, 'complete', transport);
      const archive = f.load('./lib/backup-archive');
      const crypto = f.load('./lib/backup-crypto');
      const entries = archive.extractBackupArchive(crypto.decryptBackupPayload(encrypted, password));
      const manifest = JSON.parse(entries.find((entry) => entry.name === 'manifest.json').data);
      assert.equal(manifest.backupMode, 'complete');
      assert.equal(manifest.includesMcpConfig, true);
      assert.deepEqual(JSON.parse(entries.find((entry) => entry.name === mcpEntry).data), sourceMcp);
      await f.setMcp(deviceMcp);
      await restore(f, encrypted, transport);
      assert.deepEqual(await f.getMcp(), sourceMcp);
    });
  }

  test(`${backend}: complete backup without MCP retains its replacement semantics`, async (t) => {
    const f = await fixture(t, backend);
    const encrypted = await exportedArchive(t, f, 'complete', 'buffer');
    await f.setMcp(deviceMcp);
    await restore(f, encrypted, 'buffer');
    assert.equal(await f.getMcp(), null);
  });

  test(`${backend}: legacy archives restore explicit MCP entries, including an empty server list`, async (t) => {
    const f = await fixture(t, backend);
    const archive = f.load('./lib/backup-archive');
    for (const backupMode of [undefined, 'content']) {
      for (const config of [sourceMcp, { version: 1, servers: [] }]) {
        const entries = [
          { name: 'server/state.json', data: Buffer.from(JSON.stringify(state)) },
          { name: 'client/client.json', data: Buffer.from(JSON.stringify(client)) },
          { name: mcpEntry, data: Buffer.from(JSON.stringify(config)) },
        ];
        const manifest = {
          format: 'sanmao-ai-local-backup-archive', version: 2, backupMode,
          files: entries.map(({ name, data }) => ({ name, bytes: data.length, sha256: archive.sha256(data) })),
        };
        const legacy = await archive.createBackupArchive([
          { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) }, ...entries,
        ]);
        await f.setMcp(deviceMcp);
        await restore(f, legacy, 'buffer');
        assert.deepEqual(await f.getMcp(), config);
      }
    }
  });
}

test('SQLite restore refuses live and closed WAL without overwriting committed records', async (t) => {
  const f = await fixture(t, 'sqlite');
  const sqlite = f.load('./lib/database/sqlite');
  const snapshots = f.load('./lib/local-snapshots');
  await f.setMcp(sourceMcp);
  const portable = await exportedArchive(t, f, 'complete', 'buffer');
  const local = await snapshots.createLocalSnapshot('manual');
  const databasePath = sqlite.sqliteDatabasePath(f.root);
  const db = sqlite.openSqliteDatabase(databasePath);
  const assertRestoreRefused = async () => {
    await assert.rejects(restore(f, portable, 'buffer'), /SQLite.*日志/);
    await assert.rejects(snapshots.restoreLocalSnapshot(local.path), /SQLite.*日志/);
    assert.deepEqual(await f.getMcp(), deviceMcp);
    assert.equal(f.protectionPoints(), 0);
    assert.deepEqual((await snapshots.listLocalSnapshots()).map(({ path: file }) => file), [local.path]);
  };
  try {
    assert.equal(db.prepare('PRAGMA journal_mode = WAL').get().journal_mode, 'wal');
    db.exec('PRAGMA wal_autocheckpoint = 0');
    sqlite.replaceSqliteDomain(db, 'mcp', [{ key: 'primary', value: deviceMcp }]);
    assert.ok((await stat(databasePath + '-wal')).size > 0);
    await assertRestoreRefused();
  } finally { db.close(); }
  await assert.rejects(stat(databasePath + '-wal'), { code: 'ENOENT' });
  await assertRestoreRefused();
});

for (const backend of ['json', 'sqlite']) {
  test(`${backend}: content restore preserves both local search credentials`, async (t) => {
    const f = await fixture(t, backend);
    const sourceState = {
      ...state,
      webSearchConfigs: {
        anysearch: { encryptedApiKey: 'fixture-anysearch-cipher' },
        'baidu-qianfan': { encryptedApiKey: 'fixture-qianfan-cipher' },
      },
    };
    await f.setState(sourceState);

    const encrypted = await exportedArchive(t, f, 'content', 'buffer');
    const crypto = f.load('./lib/backup-crypto');
    const archive = f.load('./lib/backup-archive');
    const entries = archive.extractBackupArchive(crypto.decryptBackupPayload(encrypted, password));
    const archivedState = JSON.parse(entries.find((entry) => entry.name === 'server/state.json').data);
    assert.deepEqual(Object.keys(archivedState.webSearchConfigs).sort(), ['anysearch', 'baidu-qianfan']);
    assert.equal(JSON.stringify(archivedState.webSearchConfigs).includes('encryptedApiKey'), false);

    const localConfigs = {
      anysearch: { encryptedApiKey: 'current-anysearch-cipher' },
      'baidu-qianfan': { encryptedApiKey: 'current-qianfan-cipher' },
    };
    await f.setState({ ...sourceState, webSearchConfigs: localConfigs });
    await restore(f, encrypted, 'buffer');

    assert.deepEqual((await f.getState()).webSearchConfigs, localConfigs);
  });
}

for (const [name, invalid, error] of [
  [mcpEntry, '{"servers":null}', /MCP 配置格式无效/],
  ['server/tasks/video-tasks.json', '[{}]', /任务记录格式无效/],
  ['server/master.key', 'not-a-key', /备份主密钥格式无效/],
]) {
  test('restore rejects invalid ' + name + ' before publishing a protection point', async (t) => {
    const f = await fixture(t, 'json');
    await f.setMcp(deviceMcp);
    const archive = f.load('./lib/backup-archive');
    const entries = [
      { name: 'server/state.json', data: Buffer.from(JSON.stringify(state)) },
      { name: 'client/client.json', data: Buffer.from(JSON.stringify(client)) },
      { name, data: Buffer.from(invalid) },
    ];
    const manifest = { format: 'sanmao-ai-local-backup-archive', version: 2,
      files: entries.map(({ name, data }) => ({ name, bytes: data.length, sha256: archive.sha256(data) })) };
    const payload = await archive.createBackupArchive([{ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) }, ...entries]);
    await assert.rejects(restore(f, payload, 'file'), error);
    assert.equal(f.protectionPoints(), 0);
    assert.deepEqual(await f.getMcp(), deviceMcp);
  });
}

test('restore preserves local artifacts and does not clear media absent from historical archives', async (t) => {
  const f = await fixture(t, 'json');
  const archive = f.load('./lib/backup-archive');
  const localImages = f.load('./lib/image-storage').getDefaultStoragePath();
  const localVideo = f.load('./lib/video-storage').getDefaultVideoStoragePath();
  const localAudio = f.load('./lib/audio-storage').getDefaultAudioStoragePath();
  const materials = [[localImages, 'keep.png'], [localVideo, 'keep.mp4'], [localAudio, 'keep.wav'], [path.join(f.root, 'artifacts'), 'keep.txt']];
  for (const [dir, name] of materials) {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, name), 'sentinel');
  }
  const entries = [
    { name: 'server/state.json', data: Buffer.from(JSON.stringify(state)) },
    { name: 'client/client.json', data: Buffer.from(JSON.stringify(client)) },
    { name: 'artifacts/imported.txt', data: Buffer.from('imported') },
  ];
  const manifest = { format: 'sanmao-ai-local-backup-archive', version: 2,
    files: entries.map(({ name, data }) => ({ name, bytes: data.length, sha256: archive.sha256(data) })) };
  const payload = await archive.createBackupArchive([{ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) }, ...entries]);
  await restore(f, payload, 'file');
  for (const [dir, name] of materials) assert.equal(await readFile(path.join(dir, name), 'utf8'), 'sentinel');
  assert.equal(await readFile(path.join(f.root, 'artifacts', 'imported.txt'), 'utf8'), 'imported');
});
