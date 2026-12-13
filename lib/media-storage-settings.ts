import { mkdir, open, rm } from 'node:fs/promises';
import path from 'node:path';
import { MEDIA_KINDS, resolveMediaStoragePaths, resolveMediaStorageRoot, rememberMediaRoots, type MediaKind, type MediaStorageSettings } from './media-paths';

export async function prepareMediaLibraryRoot(nextPath: string, previousSettings: MediaStorageSettings = {}) {
  const value = String(nextPath || '').trim();
  const nextSettings: MediaStorageSettings = { mediaStoragePath: value };
  const nextPaths = resolveMediaStoragePaths(nextSettings);
  const previousPaths = resolveMediaStoragePaths(previousSettings);
  const defaultPaths = resolveMediaStoragePaths({});

  try {
    for (const kind of MEDIA_KINDS) await verifyWritableDirectory(nextPaths[kind]);
  } catch (error) {
    throw new Error('媒体库目录不可写，请检查路径、磁盘空间和写入权限。', { cause: error });
  }

  for (const kind of MEDIA_KINDS) {
    const historical = [previousPaths[kind], nextPaths[kind]]
      .filter((candidate) => path.resolve(candidate) !== path.resolve(defaultPaths[kind]));
    if (!rememberMediaRoots(kind, historical, process.cwd(), { lookupOnly: true })) {
      throw new Error('无法记录历史媒体目录，媒体库路径未更改。请检查默认媒体库的写入权限。');
    }
  }
  return value ? resolveMediaStorageRoot(nextSettings) : '';
}

async function verifyWritableDirectory(directory: string) {
  await mkdir(directory, { recursive: true });
  const probeFile = path.join(directory, '.sanmao-storage-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(16).slice(2) + '.tmp');
  const probe = await open(probeFile, 'wx', 0o600);
  try {
    await probe.writeFile('SANMAO.AI media library write check');
  } finally {
    try { await probe.close(); } finally { await rm(probeFile, { force: true }); }
  }
}

export function mediaDirectoryFor(settings: MediaStorageSettings, kind: MediaKind) {
  return resolveMediaStoragePaths(settings)[kind];
}

export async function ensureMediaLibraryDirectories(settings: MediaStorageSettings = {}) {
  const paths = resolveMediaStoragePaths(settings);
  for (const kind of MEDIA_KINDS) await mkdir(paths[kind], { recursive: true });
  return resolveMediaStorageRoot(settings);
}
