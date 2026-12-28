import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const DEFAULT_TIMEOUT_MS = 60 * 60 * 1_000;
const EMPTY_LOCK_STALE_MS = 10_000;
const WAIT_NOTICE_INTERVAL_MS = 15_000;

function lockPathFor(root) {
  const resolvedRoot = path.resolve(root);
  const normalizedRoot = process.platform === 'win32' ? resolvedRoot.toLowerCase() : resolvedRoot;
  const key = createHash('sha256').update(normalizedRoot).digest('hex').slice(0, 24);
  return path.join(tmpdir(), `sanmao-next-build-${key}.lock`);
}

async function removeStaleLock(lockPath) {
  let lockStat;
  try {
    lockStat = await stat(lockPath);
  } catch (error) {
    return error?.code === 'ENOENT';
  }

  let owner;
  try {
    owner = JSON.parse(await readFile(lockPath, 'utf8'));
  } catch {
    if (Date.now() - lockStat.mtimeMs < EMPTY_LOCK_STALE_MS) return false;
    try { await unlink(lockPath); return true; } catch (error) { return error?.code === 'ENOENT'; }
  }

  const pid = Number(owner?.pid);
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    if (Date.now() - lockStat.mtimeMs < EMPTY_LOCK_STALE_MS) return false;
    try { await unlink(lockPath); return true; } catch (error) { return error?.code === 'ENOENT'; }
  }

  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    if (error?.code !== 'ESRCH') return false;
    try { await unlink(lockPath); return true; } catch (unlinkError) { return unlinkError?.code === 'ENOENT'; }
  }
}

export async function acquireNextBuildLock(root, { timeoutMs = DEFAULT_TIMEOUT_MS, onWait } = {}) {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) throw new RangeError('timeoutMs must be positive');

  const lockPath = lockPathFor(root);
  const token = randomUUID();
  const startedAt = Date.now();
  let nextNoticeAt = startedAt + WAIT_NOTICE_INTERVAL_MS;

  while (true) {
    try {
      const handle = await open(lockPath, 'wx');
      try {
        await handle.writeFile(JSON.stringify({ pid: process.pid, token, startedAt: new Date().toISOString() }), 'utf8');
      } finally {
        await handle.close();
      }

      let released = false;
      return async () => {
        if (released) return;
        released = true;
        try {
          const current = JSON.parse(await readFile(lockPath, 'utf8'));
          if (current.token === token) await unlink(lockPath);
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error;
        }
      };
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }

    if (await removeStaleLock(lockPath)) continue;

    const elapsedMs = Date.now() - startedAt;
    if (elapsedMs >= timeoutMs) throw new Error('等待另一个网页构建超过 60 分钟。');
    if (typeof onWait === 'function' && Date.now() >= nextNoticeAt) {
      try { onWait(elapsedMs); } catch {}
      nextNoticeAt = Date.now() + WAIT_NOTICE_INTERVAL_MS;
    }
    await delay(Math.min(1_000, timeoutMs - elapsedMs));
  }
}
