import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const LOCK_TIMEOUT_MS = 30_000;
const TRANSIENT_FILE_CODES = new Set(['EACCES', 'EBUSY', 'EEXIST', 'ENOTEMPTY', 'EPERM']);

// Windows Defender, indexers, and an old app process can hold a just-written
// file for several seconds. Keep retrying long enough to preserve the state
// update instead of converting a transient handle collision into a task error.
export const FILE_RENAME_RETRY_DELAYS_MS = [25, 75, 150, 300, 600, 1_000, 1_500, 2_000, 3_000, 5_000, 7_000, 9_000] as const;

function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM and other uncertain errors cannot prove that an owner exited.
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

function transientCode(error: unknown) {
  return String((error as NodeJS.ErrnoException | undefined)?.code || '');
}

function wait(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function removeLockDirectory(lockDir: string, ownerName?: string) {
  if (ownerName) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await unlink(path.join(lockDir, ownerName));
        break;
      } catch (error) {
        const code = transientCode(error);
        if (code === 'ENOENT') break;
        const delay = FILE_RENAME_RETRY_DELAYS_MS[attempt];
        if (!TRANSIENT_FILE_CODES.has(code) || delay === undefined) throw error;
        await wait(delay);
      }
    }
  }

  // Never recursively remove a shared lock path. Another process may already
  // have published its owner file, in which case rmdir must leave it alone.
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rmdir(lockDir);
      return;
    } catch (error) {
      const code = transientCode(error);
      if (['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(code)) return;
      const delay = FILE_RENAME_RETRY_DELAYS_MS[attempt];
      if (!TRANSIENT_FILE_CODES.has(code) || delay === undefined) throw error;
      const owners = await readdir(lockDir).catch((readError: NodeJS.ErrnoException) => {
        if (readError.code === 'ENOENT') return null;
        if (TRANSIENT_FILE_CODES.has(readError.code || '')) return [];
        throw readError;
      });
      if (owners === null || owners.length) return;
      await wait(delay);
    }
  }
}

async function clearAbandonedLock(lockDir: string) {
  const owners = await readdir(lockDir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || TRANSIENT_FILE_CODES.has(error.code || '')) return [];
    throw error;
  });
  for (const ownerName of owners) {
    const owner = ownerName.match(/^(\d+)-[0-9a-f-]{36}\.owner$/iu);
    if (owner && !processAlive(Number(owner[1]))) {
      await removeLockDirectory(lockDir, ownerName);
    }
  }
  await removeLockDirectory(lockDir);
}

async function acquireFileLock(filePath: string) {
  const lockDir = `${filePath}.lock`;
  const parentDir = path.dirname(lockDir);
  const lockName = path.basename(lockDir);
  await mkdir(parentDir, { recursive: true });

  // Recover registrations left behind if a process died before publishing its
  // lock directory. Live owners are never removed based on age alone.
  for (const entry of await readdir(parentDir)) {
    if (!entry.startsWith(`${lockName}.`) || !entry.endsWith('.pending')) continue;
    const candidate = entry.slice(lockName.length + 1, -'.pending'.length).match(/^(\d+)\.([0-9a-f-]{36})$/iu);
    if (candidate && !processAlive(Number(candidate[1]))) {
      await removeLockDirectory(path.join(parentDir, entry), `${candidate[1]}-${candidate[2]}.owner`);
    }
  }

  const token = randomUUID();
  const ownerName = `${process.pid}-${token}.owner`;
  const candidateDir = `${lockDir}.${process.pid}.${token}.pending`;
  await mkdir(candidateDir);
  let published = false;
  try {
    await writeFile(path.join(candidateDir, ownerName), '', { flag: 'wx', mode: 0o600 });
    const deadline = Date.now() + LOCK_TIMEOUT_MS;
    while (true) {
      try {
        // Publishing a non-empty directory is atomic and keeps the lock from
        // appearing empty while its owner is registering itself.
        await rename(candidateDir, lockDir);
        published = true;
        return () => removeLockDirectory(lockDir, ownerName);
      } catch (error) {
        const code = transientCode(error);
        if (!TRANSIENT_FILE_CODES.has(code)) throw error;
        await clearAbandonedLock(lockDir);
        if (Date.now() >= deadline) throw new Error('本地数据正被其他进程使用，请稍后重试。');
        await wait(25);
      }
    }
  } finally {
    if (!published) await removeLockDirectory(candidateDir, ownerName);
  }
}

export async function withFileLock<T>(filePath: string, operation: () => Promise<T> | T) {
  const release = await acquireFileLock(filePath);
  try {
    return await operation();
  } finally {
    await release();
  }
}

export async function renameWithRetry(
  from: string,
  to: string,
  renameFile: (source: string, target: string) => Promise<void> = rename,
  delays: readonly number[] = FILE_RENAME_RETRY_DELAYS_MS,
) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await renameFile(from, to);
      return;
    } catch (error) {
      const code = transientCode(error);
      const delay = delays[attempt];
      if (delay === undefined || !TRANSIENT_FILE_CODES.has(code)) throw error;
      await wait(delay);
    }
  }
}
