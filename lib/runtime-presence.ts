import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { resolveLocalDataDir } from './data-paths';

const PRESENCE_TTL_MS = 90_000;
const presenceDirectory = path.join(resolveLocalDataDir(), 'runtime-presence');
const presenceFilePattern = /^[a-f0-9]{64}\.json$/;

function clientFilePath(directory: string, clientId: string) {
  const key = createHash('sha256').update(clientId).digest('hex');
  return path.join(directory, `${key}.json`);
}

export function createRuntimePresenceStore(directory: string, ttlMs = PRESENCE_TTL_MS) {
  return {
    async touch(clientId: string, now = Date.now()) {
      if (!/^[A-Za-z0-9_-]{16,96}$/.test(clientId)) return false;
      await mkdir(directory, { recursive: true });
      const file = clientFilePath(directory, clientId);
      const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify({ lastSeenAt: now }), { encoding: 'utf8', flush: true });
        await rename(temporary, file);
        return true;
      } catch (error) {
        await rm(temporary, { force: true }).catch(() => undefined);
        throw error;
      }
    },
    async count(now = Date.now()) {
      const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
      let connectedDevices = 0;
      for (const entry of entries) {
        if (!entry.isFile() || !presenceFilePattern.test(entry.name)) continue;
        try {
          const parsed = JSON.parse(await readFile(path.join(directory, entry.name), 'utf8')) as { lastSeenAt?: unknown };
          const lastSeenAt = Number(parsed.lastSeenAt);
          if (Number.isSafeInteger(lastSeenAt) && lastSeenAt <= now + 5_000 && now - lastSeenAt <= ttlMs) connectedDevices += 1;
        } catch {}
      }
      return connectedDevices;
    },
  };
}

const runtimePresenceStore = createRuntimePresenceStore(presenceDirectory);

export function touchRuntimePresence(clientId: string) {
  return runtimePresenceStore.touch(clientId);
}

export function countConnectedRuntimeDevices() {
  return runtimePresenceStore.count();
}