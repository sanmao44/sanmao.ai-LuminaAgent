import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, stat, utimes } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { decryptBackupFile, encryptBackupFile, verifyEncryptedBackupFile } from './backup-crypto';
import { sha256File } from './backup-archive';

const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const MEDIA_STORE_LOCK_TIMEOUT_MS = 10 * 60 * 1000;
const MEDIA_STORE_LOCK_STALE_MS = 2 * 60 * 1000;
const MEDIA_STORE_LOCK_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type MediaStoreLockOwner = { pid: number; token: string; startedAt: number };

async function processIsAlive(pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException)?.code === 'EPERM'; }
}

async function readLockOwner(lockPath: string): Promise<MediaStoreLockOwner | null> {
  try {
    const parsed = JSON.parse(await readFile(lockPath, 'utf8')) as Partial<MediaStoreLockOwner>;
    if (Number.isSafeInteger(parsed.pid) && typeof parsed.token === 'string' && Number.isSafeInteger(parsed.startedAt)) {
      return parsed as MediaStoreLockOwner;
    }
  } catch {}
  return null;
}

async function clearStaleLock(lockPath: string) {
  const info = await stat(lockPath).catch(() => null);
  if (!info?.isFile()) return false;
  const owner = await readLockOwner(lockPath);
  const age = Date.now() - info.mtimeMs;
  const stale = owner
    ? (age > MEDIA_STORE_LOCK_STALE_MS && !(await processIsAlive(owner.pid))) || age > MEDIA_STORE_LOCK_MAX_AGE_MS
    : age > MEDIA_STORE_LOCK_STALE_MS;
  if (!stale) return false;

  // Rename is an atomic claim: only one contender can retire the stale owner.
  const retiredPath = lockPath + '.stale-' + randomUUID();
  try { await rename(lockPath, retiredPath); }
  catch { return true; }
  const retiredInfo = await stat(retiredPath).catch(() => null);
  const retiredOwner = await readLockOwner(retiredPath);
  const stillStale = retiredInfo && (retiredOwner
    ? ((Date.now() - retiredInfo.mtimeMs > MEDIA_STORE_LOCK_STALE_MS && !(await processIsAlive(retiredOwner.pid)))
      || Date.now() - retiredInfo.mtimeMs > MEDIA_STORE_LOCK_MAX_AGE_MS)
    : Date.now() - retiredInfo.mtimeMs > MEDIA_STORE_LOCK_STALE_MS);
  if (!stillStale) {
    try { await rename(retiredPath, lockPath); } catch { /* A newer owner has already acquired the lock. */ }
    return true;
  }
  await rm(retiredPath, { force: true });
  return true;
}

/** Serialize snapshot publication, restoration and media garbage collection across processes. */
export async function withSnapshotMediaStoreLock<T>(storeRoot: string, action: () => Promise<T>): Promise<T> {
  await mkdir(storeRoot, { recursive: true });
  const lockPath = path.join(storeRoot, '.media-store.lock');
  const waitStartedAt = Date.now();
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  let owner: MediaStoreLockOwner | null = null;
  let acquired = false;
  while (!acquired) {
    try {
      handle = await open(lockPath, 'wx', 0o600);
      owner = { pid: process.pid, token: randomUUID(), startedAt: Date.now() };
      await handle.writeFile(JSON.stringify(owner));
      await handle.sync();
      await handle.close();
      handle = null;
      acquired = true;
    } catch (error) {
      if (handle) { await handle.close().catch(() => undefined); handle = null; await rm(lockPath, { force: true }).catch(() => undefined); throw error; }
      if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error;
      await clearStaleLock(lockPath);
      if (Date.now() - waitStartedAt >= MEDIA_STORE_LOCK_TIMEOUT_MS) throw new Error('快照存储正被另一项维护操作占用，请稍后重试');
      await delay(100);
    }
  }

  const token = owner!.token;
  const heartbeat = setInterval(() => {
    void (async () => {
      const current = await readLockOwner(lockPath);
      if (current?.token === token) {
        const now = new Date();
        await utimes(lockPath, now, now).catch(() => undefined);
      }
    })();
  }, 15_000);
  heartbeat.unref?.();
  try { return await action(); }
  finally {
    clearInterval(heartbeat);
    if ((await readLockOwner(lockPath))?.token === token) await rm(lockPath, { force: true }).catch(() => undefined);
  }
}

function blobPath(storeRoot: string, sha256: string) {
  if (!SHA256_PATTERN.test(sha256)) throw new Error('快照媒体摘要无效');
  return path.join(storeRoot, 'media', sha256 + '.blob');
}

export async function hashSnapshotMedia(filePath: string) {
  const info = await stat(filePath);
  if (!info.isFile() || !Number.isSafeInteger(info.size) || info.size < 0) throw new Error('快照媒体文件状态无效');
  return { bytes: info.size, sha256: await sha256File(filePath) };
}

/** Store media once by plaintext digest; each blob remains authenticated and encrypted at rest. */
export async function ensureSnapshotMediaBlob(input: { filePath: string; storeRoot: string; bytes: number; sha256: string; password: string }) {
  const target = blobPath(input.storeRoot, input.sha256);
  const directory = path.dirname(target);
  await mkdir(directory, { recursive: true });
  try {
    await stat(target);
    await verifyEncryptedBackupFile(target, input.password, { bytes: input.bytes, sha256: input.sha256 });
    return { path: target, storedBytes: 0 };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
  }

  const temporary = path.join(directory, '.' + input.sha256 + '.' + process.pid + '.' + randomUUID() + '.tmp');
  try {
    await encryptBackupFile(input.filePath, temporary, input.password, { bytes: input.bytes, sha256: input.sha256 });
    try {
      await rename(temporary, target);
    } catch (error) {
      // Another process may have published this same content-addressed blob.
      try {
        await stat(target);
        await rm(temporary, { force: true });
        await verifyEncryptedBackupFile(target, input.password, { bytes: input.bytes, sha256: input.sha256 });
        return { path: target, storedBytes: 0 };
      } catch (existingError) {
        if ((existingError as NodeJS.ErrnoException)?.code === 'ENOENT') throw error;
        throw existingError;
      }
    }
    return { path: target, storedBytes: (await stat(target)).size };
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function restoreSnapshotMediaBlob(input: { blobPath: string; outputPath: string; password: string; bytes: number; sha256: string }) {
  await decryptBackupFile(input.blobPath, input.outputPath, input.password);
  const actual = await hashSnapshotMedia(input.outputPath).catch(async (error) => {
    await rm(input.outputPath, { force: true }).catch(() => undefined);
    throw error;
  });
  if (actual.bytes !== input.bytes || actual.sha256 !== input.sha256) {
    await rm(input.outputPath, { force: true }).catch(() => undefined);
    throw new Error('快照媒体内容校验失败');
  }
  return input.outputPath;
}

export async function listSnapshotMediaBlobs(storeRoot: string) {
  const directory = path.join(storeRoot, 'media');
  const result: Array<{ sha256: string; path: string; bytes: number }> = [];
  for (const name of await readdir(directory).catch((error: NodeJS.ErrnoException) => error.code === 'ENOENT' ? [] : Promise.reject(error))) {
    const match = /^([a-f0-9]{64})\.blob$/.exec(name);
    if (!match) continue;
    const filePath = path.join(directory, name);
    const info = await stat(filePath).catch(() => null);
    if (info?.isFile()) result.push({ sha256: match[1], path: filePath, bytes: info.size });
  }
  return result;
}

/** Caller must supply references parsed from every retained authenticated v2 snapshot. */
export async function collectUnreferencedSnapshotMedia(storeRoot: string, referenced: ReadonlySet<string>) {
  const removed: string[] = [];
  for (const blob of await listSnapshotMediaBlobs(storeRoot)) {
    if (referenced.has(blob.sha256)) continue;
    await rm(blob.path, { force: true });
    removed.push(blob.sha256);
  }
  return removed;
}
