import { readFile, stat } from 'node:fs/promises';
import { fingerprintRuntimeSources } from './runtime-source-fingerprint';
import path from 'node:path';
import packageInfo from '../package.json';
import { getRuntimeDrainStatus, recoverUnclaimedRuntimeRestart } from './runtime-operation';
import { resolveLocalDataDir } from './data-paths';

const root = process.cwd();
const dist = process.env.SANMAO_QA_DIST_DIR || '.next';
const buildIdPath = path.join(root, dist, 'BUILD_ID');
const builtFingerprintPath = path.join(root, dist, '.sanmao-source-fingerprint');
const dataDir = resolveLocalDataDir(root);
const restartStatusPath = path.join(dataDir, 'runtime-restart', 'status.json');

const dependencyFiles = ['package.json', 'package-lock.json'];
const FINGERPRINT_CACHE_MS = 3_000;
let fingerprintCache: { at: number; value: string } | null = null;

let pendingFingerprint: Promise<string> | undefined;

export async function calculateSourceFingerprint() {
  if (fingerprintCache && Date.now() - fingerprintCache.at < FINGERPRINT_CACHE_MS) return fingerprintCache.value;
  // Coalesce simultaneous status checks. A disappearing source leaves the build stale, never current.
  pendingFingerprint ??= fingerprintRuntimeSources(root).then(value => {
    fingerprintCache = { at: Date.now(), value };
    return value;
  }).catch(() => '').finally(() => { pendingFingerprint = undefined; });
  return pendingFingerprint;
}

async function readTrimmed(file: string) {
  try { return (await readFile(file, 'utf8')).trim(); } catch { return ''; }
}

export async function getRuntimeIdentity() {
  return {
    version: String(packageInfo.version || ''),
    // The launcher pins this value in the server environment. Reading the
    // mutable .next marker alone could make an older process report a newer
    // build after another process replaces the build directory.
    buildId: process.env.SANMAO_BUILD_ID || await readTrimmed(buildIdPath),
  };
}

async function readRestartStatus() {
  try {
    const content = await readFile(restartStatusPath, 'utf8');
    return JSON.parse(content.replace(/^\uFEFF/, '')) as Record<string, unknown>;
  } catch { return null; }
}

export async function recoverStaleRuntimeRestart() {
  return recoverUnclaimedRuntimeRestart(restartStatusPath);
}

async function dependenciesChangedSinceBuild() {
  const build = await stat(buildIdPath).catch(() => null);
  if (!build) return false;
  const files = await Promise.all(dependencyFiles.map((file) => stat(path.join(root, file)).catch(() => null)));
  return files.some((file) => file && file.mtimeMs >= build.mtimeMs);
}

export async function getRuntimeStatus() {
  await recoverStaleRuntimeRestart();
  const [diskBuildId, builtFingerprint, sourceFingerprint, drain, restartStatus, dependenciesChanged] = await Promise.all([
    readTrimmed(buildIdPath),
    readTrimmed(builtFingerprintPath),
    calculateSourceFingerprint(),
    getRuntimeDrainStatus(),
    readRestartStatus(),
    dependenciesChangedSinceBuild(),
  ]);
  const buildId = process.env.SANMAO_BUILD_ID || diskBuildId;
  return {
    ok: true,
    version: packageInfo.version,
    buildId,
    builtFingerprint,
    sourceFingerprint,
    sourceStale: !diskBuildId || diskBuildId !== buildId || !builtFingerprint || builtFingerprint !== sourceFingerprint,
    dependenciesChanged,
    pid: process.pid,
    networkMode: process.env.SANMAO_NETWORK_MODE === 'lan' ? 'lan' : 'local',
    lifecycleEnabled: process.env.SANMAO_LIFECYCLE === '1',
    ...drain,
    restartStatus,
  };
}

export function runtimeOperationLockPath() {
  return path.join(dataDir, 'update-staging', 'update.lock');
}

export function runtimeRestartStatusPath() {
  return restartStatusPath;
}
