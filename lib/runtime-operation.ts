import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { resolveLocalDataDir } from './data-paths';
import type { RuntimeRestartStatus } from '../packages/contracts/runtime-service';

const dataDir = resolveLocalDataDir();
const requestDir = path.join(dataDir, 'runtime-requests');
const drainPath = path.join(dataDir, 'runtime-draining.json');
const operationLockPath = path.join(dataDir, 'update-staging', 'update.lock');
const coordinationLockPath = path.join(dataDir, 'runtime-coordination.lock');
const MARKER_STALE_MS = 10 * 60 * 1000;
const COORDINATION_LOCK_TIMEOUT_MS = 30_000;
const runtimeInstanceId = process.env.SANMAO_RUNTIME_INSTANCE_ID || randomUUID();
if (!process.env.SANMAO_RUNTIME_INSTANCE_ID) process.env.SANMAO_RUNTIME_INSTANCE_ID = runtimeInstanceId;

export class RuntimeDrainingError extends Error {
  constructor() {
    super('SANMAO.AI 正在准备重启，请稍候再试。');
    this.name = 'RuntimeDrainingError';
  }
}

type RuntimeRequestRecord = {
  id: string;
  instanceId?: string;
  pid: number;
  kind: string;
  startedAt: string;
  lastSeenAt: string;
};

type RuntimeDrainMarker = {
  operationId: string;
  instanceId?: string;
  pid: number;
  startedAt: string;
};

export type RuntimeOperationLock = {
  kind: 'restart' | 'update';
  operationId: string;
  token: string;
  instanceId?: string;
  pid: number;
  startedAt: string;
  jobId?: string;
};

const CLAIMED_RUNTIME_RESTART_STATES = new Set<RuntimeRestartStatus['state']>([
  'stopping',
  'building',
  'rolling-back',
  'completed',
  // A helper can fail and exit before the route's first status poll. Its
  // terminal status still proves that it handled the operation.
  'failed',
  'failed-rolled-back',
]);

export function hasRuntimeHelperClaim(input: {
  operationId: string;
  token: string;
  processId: number;
  lock?: Partial<RuntimeOperationLock> | null;
  status?: RuntimeRestartStatus | null;
}) {
  const lockPid = Number(input.lock?.pid);
  const lockClaimed = input.lock?.token === input.token
    && input.lock.operationId === input.operationId
    && Number.isSafeInteger(lockPid)
    && lockPid > 0
    && lockPid !== input.processId;
  const statusHelperPid = Number(input.status?.helperPid);
  const statusNeedsHelperIdentity = input.status?.state === 'failed' || input.status?.state === 'failed-rolled-back';
  const statusClaimed = input.status?.operationId === input.operationId
    && CLAIMED_RUNTIME_RESTART_STATES.has(input.status.state)
    && (!statusNeedsHelperIdentity
      || (Number.isSafeInteger(statusHelperPid) && statusHelperPid > 0 && statusHelperPid !== input.processId));
  return lockClaimed || statusClaimed;
}

export type RuntimeDrainStatus = {
  draining: boolean;
  activeRequests: number;
  requestIds: string[];
};

function requestPath(id: string) {
  return path.join(requestDir, `${id}.json`);
}

async function isProcessAlive(pid: number) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function readDrainMarker() {
  try {
    const marker = JSON.parse(await readFile(drainPath, 'utf8')) as Partial<RuntimeDrainMarker>;
    if (!marker.operationId || !Number.isInteger(Number(marker.pid)) || !marker.startedAt) return null;
    return marker as RuntimeDrainMarker;
  } catch {
    return null;
  }
}

async function drainMarkerExists() {
  return Boolean(await stat(drainPath).catch(() => null));
}

async function cleanupStaleDrainMarker() {
  if (!(await drainMarkerExists())) return;
  const marker = await readDrainMarker();
  let startedAt = marker ? Date.parse(marker.startedAt) : NaN;
  if (!Number.isFinite(startedAt)) {
    startedAt = (await stat(drainPath).catch(() => null))?.mtimeMs || NaN;
  }
  const pid = marker ? Number(marker.pid) : 0;
  const reusedCurrentPid = marker?.pid === process.pid && Boolean(marker.instanceId) && marker.instanceId !== runtimeInstanceId;
  if (reusedCurrentPid || (Number.isFinite(startedAt) && Date.now() - startedAt > MARKER_STALE_MS && !await isProcessAlive(pid))) {
    await rm(drainPath, { force: true }).catch(() => undefined);
  }
}

async function cleanupStaleRequests() {
  const entries = await readdir(requestDir, { withFileTypes: true }).catch(() => []);
  await Promise.all(entries.filter((entry) => entry.isFile() && entry.name.endsWith('.json')).map(async (entry) => {
    const file = path.join(requestDir, entry.name);
    try {
      const record = JSON.parse(await readFile(file, 'utf8')) as Partial<RuntimeRequestRecord>;
      const alive = await isProcessAlive(Number(record.pid));
      const lastSeenAt = Date.parse(String(record.lastSeenAt || record.startedAt || ''));
      const reusedCurrentPid = Number(record.pid) === process.pid && Boolean(record.instanceId) && record.instanceId !== runtimeInstanceId;
      // A live process may legitimately own a request for more than two hours
      // (video/image providers can be slow). Never discard a live request just
      // because it is old; only dead or malformed records are stale.
      if (!alive || reusedCurrentPid || !Number.isFinite(lastSeenAt)) await rm(file, { force: true });
    } catch {
      await rm(file, { force: true }).catch(() => undefined);
    }
  }));
}

async function readOperationLock() {
  try {
    return JSON.parse((await readFile(operationLockPath, 'utf8')).replace(/^\uFEFF/, '')) as Partial<RuntimeOperationLock>;
  } catch {
    return null;
  }
}

async function cleanupStaleOperationLock() {
  const lock = await readOperationLock();
  const file = await stat(operationLockPath).catch(() => null);
  if (!lock && !file) return false;
  const startedAt = lock ? Date.parse(String(lock.startedAt || '')) : NaN;
  const age = Number.isFinite(startedAt) ? Date.now() - startedAt : file ? Date.now() - file.mtimeMs : 0;
  const reusedCurrentPid = Number(lock?.pid) === process.pid && Boolean(lock?.instanceId) && lock?.instanceId !== runtimeInstanceId;
  if (!reusedCurrentPid && (age <= MARKER_STALE_MS || await isProcessAlive(Number(lock?.pid)))) return false;
  await rm(operationLockPath, { force: true }).catch(() => undefined);
  return true;
}

type RuntimeCoordinationLock = { token: string; pid: number; startedAt: string };

async function readCoordinationLock() {
  try {
    return JSON.parse(await readFile(coordinationLockPath, 'utf8')) as Partial<RuntimeCoordinationLock>;
  } catch {
    return null;
  }
}

async function cleanupStaleCoordinationLock() {
  const lock = await readCoordinationLock();
  const file = await stat(coordinationLockPath).catch(() => null);
  if (!lock && !file) return false;
  const startedAt = lock ? Date.parse(String(lock.startedAt || '')) : NaN;
  const age = Number.isFinite(startedAt) ? Date.now() - startedAt : file ? Date.now() - file.mtimeMs : 0;
  if (age <= COORDINATION_LOCK_TIMEOUT_MS || await isProcessAlive(Number(lock?.pid))) return false;
  await rm(coordinationLockPath, { force: true }).catch(() => undefined);
  return true;
}

async function withRuntimeCoordination<T>(operation: () => Promise<T>) {
  await mkdir(dataDir, { recursive: true });
  const deadline = Date.now() + COORDINATION_LOCK_TIMEOUT_MS;
  const token = randomUUID();
  while (true) {
    try {
      const handle = await open(coordinationLockPath, 'wx');
      let writeError: unknown = null;
      try {
        await handle.writeFile(JSON.stringify({ token, pid: process.pid, startedAt: new Date().toISOString() }));
      } catch (error) {
        writeError = error;
      }
      await handle.close();
      if (writeError) {
        await rm(coordinationLockPath, { force: true }).catch(() => undefined);
        throw writeError;
      }
      break;
    } catch {
      await cleanupStaleCoordinationLock();
      if (Date.now() >= deadline) throw new Error('runtime coordination lock timeout');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  try {
    return await operation();
  } finally {
    const lock = await readCoordinationLock();
    if (lock?.token === token) await rm(coordinationLockPath, { force: true }).catch(() => undefined);
  }
}

export function runtimeOperationLockPath() {
  return operationLockPath;
}

export async function acquireRuntimeOperationLock(
  kind: RuntimeOperationLock['kind'],
  operationId: string,
  jobId?: string,
) {
  try {
    return await withRuntimeCoordination(async () => {
      await cleanupStaleOperationLock();
      await mkdir(path.dirname(operationLockPath), { recursive: true });
      const token = randomUUID();
      let handle;
      try {
        handle = await open(operationLockPath, 'wx');
      } catch {
        if (!(await cleanupStaleOperationLock())) return null;
        try {
          handle = await open(operationLockPath, 'wx');
        } catch {
          return null;
        }
      }
      const lock: RuntimeOperationLock = {
        kind,
        operationId,
        token,
        instanceId: runtimeInstanceId,
        pid: process.pid,
        startedAt: new Date().toISOString(),
        ...(jobId ? { jobId } : {}),
      };
      try {
        await handle.writeFile(JSON.stringify(lock));
      } catch (error) {
        await handle.close().catch(() => undefined);
        await rm(operationLockPath, { force: true }).catch(() => undefined);
        throw error;
      }
      await handle.close();
      return { token, lock };
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'runtime coordination lock timeout') return null;
    throw error;
  }
}

/** Recover only an old restart that never left the server process. A claimed
 * helper changes the lock PID, while active requests and the drain marker keep
 * this path from interrupting real work. */
export async function recoverUnclaimedRuntimeRestart(statusPath: string) {
  try {
    return await withRuntimeCoordination(async () => {
      const status = await readFile(statusPath, 'utf8')
        .then((content) => JSON.parse(content.replace(/^\uFEFF/, '')) as RuntimeRestartStatus)
        .catch(() => null);
      if (!status || status.state !== 'starting' || !status.operationId || !status.startedAt) return null;

      const startedAt = Date.parse(status.startedAt);
      if (!Number.isFinite(startedAt) || Date.now() - startedAt < MARKER_STALE_MS) return null;

      const lock = await readOperationLock();
      const marker = await readDrainMarker();
      if (
        !lock?.token || lock.kind !== 'restart' || lock.operationId !== status.operationId
        || lock.pid !== process.pid || lock.instanceId !== runtimeInstanceId
        || marker?.operationId !== status.operationId || marker.pid !== process.pid
        || marker.instanceId !== runtimeInstanceId
      ) return null;

      await cleanupStaleRequests();
      const requests = await readdir(requestDir, { withFileTypes: true }).catch(() => []);
      if (requests.some((entry) => entry.isFile() && entry.name.endsWith('.json'))) return null;

      const recovered: RuntimeRestartStatus = {
        ...status,
        state: 'failed',
        updatedAt: new Date().toISOString(),
        progressPercent: 100,
        progressMessage: '已解除卡住的启动任务，可以重新尝试。',
        error: '启动进程未能接管任务，卡住的状态已自动恢复。',
      };
      const temporary = `${statusPath}.${status.operationId}.recovered.tmp`;
      await writeFile(temporary, JSON.stringify(recovered, null, 2), 'utf8');
      await rename(temporary, statusPath);

      const latestLock = await readOperationLock();
      if (latestLock?.token === lock.token && latestLock.operationId === status.operationId) {
        await rm(operationLockPath, { force: true }).catch(() => undefined);
      }
      const latestMarker = await readDrainMarker();
      if (latestMarker?.operationId === status.operationId) await rm(drainPath, { force: true }).catch(() => undefined);
      return recovered;
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'runtime coordination lock timeout') return null;
    throw error;
  }
}

export async function operationLockMatches(token: string) {
  const lock = await readOperationLock();
  return Boolean(lock?.token && lock.token === token);
}

export async function removeOwnedRuntimeOperationLock(token: string) {
  if (!(await operationLockMatches(token))) return false;
  await rm(operationLockPath, { force: true }).catch(() => undefined);
  return true;
}

export async function getRuntimeDrainStatus(): Promise<RuntimeDrainStatus> {
  await cleanupStaleDrainMarker();
  await cleanupStaleRequests();
  const entries = await readdir(requestDir, { withFileTypes: true }).catch(() => []);
  const requestIds = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name.slice(0, -'.json'.length));
  return { draining: await drainMarkerExists(), activeRequests: requestIds.length, requestIds };
}

export async function beginRuntimeRequest(kind: string): Promise<() => Promise<void>> {
  const { record, requestFile } = await withRuntimeCoordination(async () => {
    await cleanupStaleDrainMarker();
    if (await drainMarkerExists()) throw new RuntimeDrainingError();
    await mkdir(requestDir, { recursive: true });
    const id = randomUUID();
    const nextRecord: RuntimeRequestRecord = { id, instanceId: runtimeInstanceId, pid: process.pid, kind, startedAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() };
    const file = await open(requestPath(id), 'wx');
    try {
      await file.writeFile(JSON.stringify(nextRecord));
    } finally {
      await file.close();
    }
    return { record: nextRecord, requestFile: requestPath(id) };
  });

  let released = false;
  const heartbeat = setInterval(() => {
    if (released) return;
    void writeFile(requestFile, JSON.stringify({ ...record, lastSeenAt: new Date().toISOString() })).catch(() => undefined);
  }, 30_000);
  heartbeat.unref?.();
  return async () => {
    if (released) return;
    released = true;
    clearInterval(heartbeat);
    await rm(requestFile, { force: true }).catch(() => undefined);
  };
}

export async function withRuntimeRequest<T>(kind: string, operation: () => Promise<T>) {
  const release = await beginRuntimeRequest(kind);
  try {
    return await operation();
  } finally {
    await release();
  }
}

export async function beginRuntimeDrain(operationId: string = randomUUID()) {
  let created = false;
  try {
    created = await withRuntimeCoordination(async () => {
      await cleanupStaleDrainMarker();
      await mkdir(dataDir, { recursive: true });
      try {
      await writeFile(drainPath, JSON.stringify({ operationId, instanceId: runtimeInstanceId, pid: process.pid, startedAt: new Date().toISOString() }), { flag: 'wx' });
        return true;
      } catch {
        return false;
      }
    });
  } catch {
    return null;
  }
  if (!created) return null;
  return getRuntimeDrainStatus();
}

export async function cancelRuntimeDrain(operationId?: string) {
  if (operationId) {
    const marker = await readDrainMarker();
    if (marker?.operationId && marker.operationId !== operationId) return;
  }
  await rm(drainPath, { force: true }).catch(() => undefined);
}

export async function waitForRuntimeIdle(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await getRuntimeDrainStatus();
    if (status.activeRequests === 0) return status;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return getRuntimeDrainStatus();
}
