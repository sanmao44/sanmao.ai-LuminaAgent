import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, copyFile, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { UpdateStatus } from '@/lib/update';
import {
  acquireRuntimeOperationLock,
  beginRuntimeDrain,
  cancelRuntimeDrain,
  operationLockMatches,
  removeOwnedRuntimeOperationLock,
} from '@/lib/runtime-operation';
import { resolveLocalDataDir } from '@/lib/data-paths';

const MAX_UPDATE_BYTES = 150 * 1024 * 1024;
const MAX_PACKAGE_SOURCES = 6;
const OFFICIAL_DOWNLOAD_TIMEOUT_MS = 120_000;
const MIRROR_DOWNLOAD_TIMEOUT_MS = 60_000;
// Reachable GitHub acceleration mirrors. ghfast.top and gh-proxy.com are the
// currently healthy ones; operators can override via SANMAO_UPDATE_GITHUB_PROXIES.
const DEFAULT_GITHUB_PROXIES = ['https://ghfast.top/', 'https://gh-proxy.com/'];

export type UpdateProgressStage = 'queued' | 'downloading' | 'verifying' | 'starting' | 'completed' | 'failed';

export type UpdateProgress = {
  jobId: string;
  version: string;
  stage: UpdateProgressStage;
  message: string;
  percent: number | null;
  downloadedBytes: number;
  totalBytes: number | null;
  startedAt: string;
  updatedAt: string;
  error?: string;
};

export class LocalUpdateBusyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LocalUpdateBusyError';
  }
}

type LocalUpdateOptions = {
  jobId?: string;
  port?: number;
  operationToken?: string;
};

const progressJobs = new Map<string, UpdateProgress>();
const progressFilePath = join(resolveLocalDataDir(), 'update-staging', 'update-progress.json');
let progressWriteQueue: Promise<void> = Promise.resolve();

function nowIso() {
  return new Date().toISOString();
}

function versionParts(value: string) {
  const match = String(value || '').trim().replace(/^v/i, '').match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  return match ? [Number(match[1]), Number(match[2] || 0), Number(match[3] || 0)] : [0, 0, 0];
}

function compareVersions(left: string, right: string) {
  const a = versionParts(left);
  const b = versionParts(right);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
  }
  return 0;
}

export function isCompletedUpdateProgressStale(progress: Pick<UpdateProgress, 'stage' | 'version'>, currentVersion: string) {
  return progress.stage === 'completed' && Boolean(currentVersion) && compareVersions(currentVersion, progress.version) >= 0;
}

export function isUpdateProgressStale(
  progress: Pick<UpdateProgress, 'stage' | 'version'> & Partial<Pick<UpdateProgress, 'message'>>,
  currentVersion: string,
) {
  // Older clients incorrectly marked the updater as completed immediately
  // after launch. That record cannot describe a finished update and would
  // otherwise survive a failed rollback forever.
  if (progress.stage === 'completed' && progress.message === '更新程序已启动，应用正在重启…') return true;
  if (!currentVersion) return false;
  // Once the running app already equals/exceeds the update target, the record is
  // no longer relevant - including a failed one. Without this, a stale
  // "更新失败" tray would reappear forever after the target version is reached
  // by another path (e.g. a fresh source checkout or a reinstall).
  if (compareVersions(currentVersion, progress.version) >= 0) return true;
  // For a target still newer than the installed version, keep the record
  // (including a failure) visible so the user can retry. It is dropped when the
  // target is reached or the user explicitly dismisses it.
  return false;
}

function persistUpdateProgress(progress: UpdateProgress) {
  const temporaryPath = `${progressFilePath}.${progress.jobId}.tmp`;
  progressWriteQueue = progressWriteQueue.then(async () => {
    try {
      await mkdir(dirname(progressFilePath), { recursive: true });
      await writeFile(temporaryPath, JSON.stringify(progress, null, 2), 'utf8');
      await rename(temporaryPath, progressFilePath);
    } catch {
      // The in-memory progress remains authoritative while this process lives.
    }
  });
}

async function readPersistedUpdateProgress() {
  try {
    const parsed = JSON.parse((await readFile(progressFilePath, 'utf8')).replace(/^\uFEFF/, '')) as Partial<UpdateProgress>;
    if (!parsed.jobId || !parsed.version || !parsed.stage || !parsed.updatedAt) return null;
    return parsed as UpdateProgress;
  } catch {
    return null;
  }
}

async function clearPersistedUpdateProgress() {
  await progressWriteQueue;
  await rm(progressFilePath, { force: true }).catch(() => undefined);
}

/** Drop a progress record (usually a failed one) after the user dismisses it. */
export async function clearUpdateProgress(jobId?: string) {
  if (jobId) {
    progressJobs.delete(jobId);
  } else {
    const latest = [...progressJobs.values()]
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];
    if (latest) progressJobs.delete(latest.jobId);
  }
  await clearPersistedUpdateProgress();
}

export function createUpdateJob(version: string) {
  const jobId = randomUUID();
  const now = nowIso();
  const progress: UpdateProgress = {
    jobId,
    version,
    stage: 'queued',
    message: '正在准备更新任务…',
    percent: 0,
    downloadedBytes: 0,
    totalBytes: null,
    startedAt: now,
    updatedAt: now,
  };
  progressJobs.set(jobId, progress);
  persistUpdateProgress(progress);
  return progress;
}

export function getUpdateProgress(jobId: string) {
  return progressJobs.get(jobId) || null;
}

export function getActiveUpdateProgress() {
  return [...progressJobs.values()]
    .filter((progress) => !['completed', 'failed'].includes(progress.stage))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0] || null;
}

export async function getLatestUpdateProgress(jobId?: string, currentVersion?: string) {
  const memoryProgress = jobId
    ? progressJobs.get(jobId) || null
    : [...progressJobs.values()].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0] || null;
  const persistedProgress = await readPersistedUpdateProgress();
  const candidates = [memoryProgress, persistedProgress].filter((progress): progress is UpdateProgress => {
    if (!progress) return false;
    return !jobId || progress.jobId === jobId;
  });
  const latest = candidates.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0] || null;
  if (latest && currentVersion && isUpdateProgressStale(latest, currentVersion)) {
    progressJobs.delete(latest.jobId);
    await clearPersistedUpdateProgress();
    return null;
  }
  return latest;
}

function setUpdateProgress(jobId: string, patch: Partial<UpdateProgress>) {
  const current = progressJobs.get(jobId);
  if (!current) return;
  const next = { ...current, ...patch, updatedAt: nowIso() };
  progressJobs.set(jobId, next);
  persistUpdateProgress(next);
}

function formatBytes(value: number) {
  if (!Number.isFinite(value) || value < 1024) return `${Math.max(0, Math.round(value))} B`;
  const units = ['KB', 'MB', 'GB'];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size.toFixed(size >= 10 ? 0 : 1)} ${units[index]}`;
}

function updaterScriptName() {
  return process.platform === 'win32' ? 'apply-update.ps1' : 'apply-update.sh';
}

function updaterCommand() {
  if (process.platform === 'win32') return 'powershell.exe';
  return 'sh';
}

function powershellLiteral(value: string) {
  return `'${value.replace(/'/g, "''")}'`;
}

function updaterArguments(scriptPath: string, archivePath: string, targetPath: string, version: string, logPath: string, port: number, progressPath: string, operationToken: string) {
  if (process.platform === 'win32') {
    // Windows PowerShell started directly with detached:true can exit with
    // code 0 without executing -File. Use a short foreground trampoline;
    // Start-Process creates the real updater independently of this server.
    const scriptArgs = [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
      '-ArchivePath',
      archivePath,
      '-TargetPath',
      targetPath,
      '-ProcessId',
      String(process.pid),
      '-Version',
      version,
      '-LogPath',
      logPath,
      '-Port',
      String(port),
      '-ProgressPath',
      progressPath,
      '-OperationToken',
      operationToken,
    ].map(powershellLiteral).join(', ');
    const command = `Start-Process -FilePath 'powershell.exe' -ArgumentList @(${scriptArgs}) -WorkingDirectory ${powershellLiteral(targetPath)} -WindowStyle Hidden`;
    return ['-NoProfile', '-Command', command];
  }
  return [scriptPath, archivePath, targetPath, String(process.pid), version, logPath, String(port), progressPath, operationToken];
}

/**
 * A detached child can fail after spawn() returns. Wait for the OS-level
 * spawn acknowledgement so the UI never reports 100% for a process that was
 * not actually created. The updater's own log covers failures after spawn.
 */
function waitForUpdaterSpawn(child: ChildProcess) {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      child.off('spawn', onSpawn);
      child.off('error', onError);
      child.off('exit', onExit);
    };
    const onSpawn = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onError = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`更新程序启动失败：${error.message}`));
    };
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      const reason = signal ? `信号 ${signal}` : `退出码 ${code ?? '未知'}`;
      reject(new Error(`更新程序未能启动（${reason}）`));
    };
    child.once('spawn', onSpawn);
    child.once('error', onError);
    child.once('exit', onExit);
  });
}

async function waitForUpdaterHandshake(logPath: string) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const log = await readFile(logPath, 'utf8');
      if (/更新失败：|更新后找不到|未能在 15 秒内退出|版本不匹配|没有找到有效/.test(log)) {
        const lastLine = log.trim().split(/\r?\n/).at(-1) || '更新脚本执行失败';
        throw new Error(lastLine.replace(/^\[[^\]]+\]\s*/, ''));
      }
      if (log.includes('开始应用 SANMAO.AI')) return;
    } catch (error) {
      if (error instanceof Error && !/ENOENT|更新脚本执行失败/.test(error.message)) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  throw new Error('更新程序已创建，但没有开始执行；请查看更新日志后重试');
}

class UpdateIntegrityError extends Error {}
class MissingUpdatePackage extends Error {}

// Resolve a renamed asset only within the original release. Never substitute
// the latest tag, a source archive, or a checksum supplied by the lookup.
async function resolveReleaseAsset(source: string, sha256: string) {
  const github = unwrapGithubUrl(source);
  if (!github) return [];
  const match = github.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/releases\/download\/(v?\d+\.\d+\.\d+)\/[^/?#]+\.zip$/i);
  if (!match) return [];
  const [, repo, tag] = match;
  const response = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${tag}`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'SANMAO.AI local updater' },
    signal: AbortSignal.timeout(8000),
    redirect: 'error',
  });
  if (!response.ok) return [];
  const release = await response.json();
  if (release.tag_name !== tag || release.draft || !Array.isArray(release.assets)) return [];
  for (const asset of release.assets) {
    if (asset?.state !== 'uploaded' || typeof asset.name !== 'string' || !/^[\w.-]+\.zip$/i.test(asset.name)) continue;
    if (asset.digest !== `sha256:${sha256.toLowerCase()}` || !Number.isSafeInteger(asset.id) || asset.id <= 0) continue;
    const url = `https://github.com/${repo}/releases/download/${tag}/${asset.name}`;
    return [
      `https://api.github.com/repos/${repo}/releases/assets/${asset.id}`,
      ...githubProxyVariants(url),
      url,
    ].filter(isValidPackageSource);
  }
  return [];
}

async function downloadToFile(
  url: string,
  destination: string,
  expectedSha256: string,
  onProgress?: (downloadedBytes: number, totalBytes: number | null) => void,
  timeoutMs = OFFICIAL_DOWNLOAD_TIMEOUT_MS,
) {
  const accept = url.startsWith('https://api.github.com/') ? 'application/octet-stream' : 'application/zip, application/octet-stream';
  const response = await fetch(url, {
    redirect: 'follow',
    headers: { Accept: accept, 'User-Agent': 'SANMAO.AI local updater' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (response.status === 404) {
    await response.body?.cancel().catch(() => undefined);
    throw new MissingUpdatePackage('更新包下载失败：HTTP 404');
  }
  if (!response.ok || !response.body) throw new Error(`更新包下载失败：HTTP ${response.status}`);

  const contentLength = Number(response.headers.get('content-length') || 0);
  const totalBytes = contentLength > 0 ? contentLength : null;
  if (contentLength > MAX_UPDATE_BYTES) throw new Error('更新包超过 150 MB，已停止更新');

  const handle = await open(destination, 'w');
  const hash = createHash('sha256');
  const reader = response.body.getReader();
  let total = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const buffer = Buffer.from(chunk.value);
      total += buffer.byteLength;
      if (total > MAX_UPDATE_BYTES) throw new Error('更新包超过 150 MB，已停止更新');
      hash.update(buffer);
      await handle.write(buffer);
      onProgress?.(total, totalBytes);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    await handle.close();
  }

  const actualSha256 = hash.digest('hex');
  const expectedSha256Normalized = expectedSha256.toLowerCase();
  if (actualSha256 !== expectedSha256Normalized) {
    throw new UpdateIntegrityError(
      '更新包 SHA-256 校验失败：更新清单记录 ' + expectedSha256Normalized + '，下载包实际为 ' + actualSha256 + '。' +
      '请确认发布时 update.json 的 sha256 与 Release 压缩包一致，或稍后重试。',
    );
  }

  return { bytes: total, sha256: actualSha256 };
}

export async function downloadFromSources(
  sources: string[],
  destination: string,
  expectedSha256: string,
  onAttempt: (index: number, total: number) => void,
  onProgress?: (downloadedBytes: number, totalBytes: number | null) => void,
  officialUrls: ReadonlySet<string> = new Set<string>(),
) {
  let lastError: unknown;
  let missingSource: string | undefined;
  let integrityError: Error | undefined;
  const candidates = [...sources];
  let attemptIndex = 0;
  const initialCount = candidates.length;
  for (let i = 0; i < candidates.length; i += 1) {
    const source = candidates[i];
    const official = officialUrls.has(source) || source.startsWith('https://api.github.com/');
    const timeoutMs = official ? OFFICIAL_DOWNLOAD_TIMEOUT_MS : MIRROR_DOWNLOAD_TIMEOUT_MS;
    for (let retry = 0; retry < 2; retry += 1) {
      onAttempt(attemptIndex, candidates.length * 2);
      attemptIndex += 1;
      try {
        return await downloadToFile(source, destination, expectedSha256, onProgress, timeoutMs);
      } catch (error) {
        lastError = error;
        await rm(destination, { force: true }).catch(() => undefined);
        if (error instanceof MissingUpdatePackage) {
          if (unwrapGithubUrl(source)) missingSource ??= source;
          break;
        }
        if (error instanceof UpdateIntegrityError) {
          integrityError = error;
          break;
        }
        if (retry === 0) await new Promise((resolve) => setTimeout(resolve, 600));
      }
    }
    if (i + 1 === initialCount && missingSource) {
      const resolved = await resolveReleaseAsset(missingSource, expectedSha256).catch(() => []);
      for (const url of resolved.slice(0, MAX_PACKAGE_SOURCES)) {
        if (!candidates.includes(url)) candidates.push(url);
      }
    }
  }
  if (integrityError) throw integrityError;
  if (missingSource) throw new Error('更新包下载失败：HTTP 404，未能获取与清单匹配的发布包。请稍后重新检查更新，或联系发布者核对 ZIP 文件名。');
  throw lastError instanceof Error ? lastError : new Error('更新包下载失败，已尝试多个更新源，请检查网络后重试');
}

export function githubArchiveFallback(url: string) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.toLowerCase() !== 'codeload.github.com') return undefined;
    const match = parsed.pathname.match(/^\/([^/]+)\/([^/]+)\/zip\/refs\/tags\/(.+?)(?:\.zip)?\/?$/);
    if (!match) return undefined;
    const [, owner, repo, tag] = match;
    return `https://github.com/${owner}/${repo}/archive/refs/tags/${encodeURIComponent(decodeURIComponent(tag))}.zip`;
  } catch {
    return undefined;
  }
}

function configuredPackageMirrors() {
  return (process.env.SANMAO_UPDATE_MIRRORS || '')
    .split(/[\r\n,]+/)
    .map((value) => value.trim())
    .filter(Boolean);
}

function configuredGitHubProxies() {
  const configured = (process.env.SANMAO_UPDATE_GITHUB_PROXIES || '')
    .split(/[\r\n,]+/)
    .map((value) => value.trim())
    .filter(Boolean);
  return configured.length ? configured : DEFAULT_GITHUB_PROXIES;
}

function isValidPackageSource(value: string) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname) && !parsed.username && !parsed.password && !parsed.hash;
  } catch {
    return false;
  }
}

// Recover the underlying GitHub URL from a proxy-wrapped source such as
// https://ghfast.top/https://github.com/... so alternate proxies can be tried.
function unwrapGithubUrl(url: string) {
  try {
    const parsed = new URL(url);
    if (['github.com', 'codeload.github.com'].includes(parsed.hostname.toLowerCase())) return url;
    const match = url.match(/^(?:https?:)?\/\/[^/]+\/(https:\/\/github\.com\/.*|https:\/\/codeload\.github\.com\/.*)$/i);
    return match ? match[1] : undefined;
  } catch {
    return undefined;
  }
}

function githubProxyVariants(url: string) {
  try {
    const parsed = new URL(url);
    if (!['github.com', 'codeload.github.com'].includes(parsed.hostname.toLowerCase())) return [];
    return configuredGitHubProxies().map((proxy) => `${proxy.endsWith('/') ? proxy : `${proxy}/`}${url}`);
  } catch {
    return [];
  }
}

export function packageSourceCandidates(status: UpdateStatus) {
  const mirrors = Array.isArray(status.mirrorUrls) ? status.mirrorUrls : [];
  const fallback = status.packageUrl ? githubArchiveFallback(status.packageUrl) : undefined;
  const officialSources = [status.packageUrl, fallback].filter(Boolean) as string[];

  // Collect every GitHub-addressable URL (including proxy-wrapped mirrors) so a
  // dead mirror can fall back to the other built-in GitHub proxies.
  const githubUrls = [...officialSources, ...mirrors, ...configuredPackageMirrors()]
    .map((value) => unwrapGithubUrl(value))
    .filter((value): value is string => Boolean(value));
  const proxyVariants = [...new Set(githubUrls)].flatMap(githubProxyVariants);

  const candidates = [
    ...mirrors,
    ...configuredPackageMirrors(),
    ...proxyVariants,
    ...officialSources,
  ].filter(Boolean) as string[];
  return [...new Set(candidates)].filter(isValidPackageSource).slice(0, MAX_PACKAGE_SOURCES);
}

export async function runLocalUpdate(status: UpdateStatus, options: LocalUpdateOptions = {}) {
  const jobId = options.jobId || createUpdateJob(status.latestVersion || 'unknown').jobId;
  const operationToken = options.operationToken;
  const port = Number.isInteger(options.port) && Number(options.port) >= 1024 && Number(options.port) <= 65525
    ? Number(options.port)
    : 0;
  const root = process.cwd();
  const scriptsDir = join(root, 'scripts');
  const updaterSource = join(scriptsDir, updaterScriptName());
  const stagingDir = join(resolveLocalDataDir(root), 'update-staging');
  let archivePath = '';
  let updaterPath = '';
  let metadataPath = '';
  let logPath = '';
  let updaterSpawned = false;

  try {
    if (!status.hasUpdate || !status.canApply || !status.packageUrl || !status.sha256 || !status.latestVersion) {
      throw new Error('当前更新没有满足本地安全更新条件');
    }
    if (!operationToken || !(await operationLockMatches(operationToken))) {
      throw new Error('更新任务锁定失败，请稍后重试');
    }
    await access(updaterSource, constants.R_OK);
    await mkdir(stagingDir, { recursive: true });
    setUpdateProgress(jobId, { stage: 'queued', message: '正在准备更新任务…', percent: 0 });

    const safeVersion = status.latestVersion.replace(/[^0-9A-Za-z._-]/g, '_');
    archivePath = join(stagingDir, `sanmao-update-${safeVersion}.zip`);
    updaterPath = join(stagingDir, `apply-update-${safeVersion}${process.platform === 'win32' ? '.ps1' : '.sh'}`);
    metadataPath = join(stagingDir, `sanmao-update-${safeVersion}.json`);
    logPath = join(stagingDir, `update-${safeVersion}.log`);
    await rm(archivePath, { force: true });
    await rm(logPath, { force: true });
    await copyFile(updaterSource, updaterPath);
    const sources = packageSourceCandidates(status);
    if (!sources.length) throw new Error('没有找到可用的更新源');
    setUpdateProgress(jobId, { stage: 'downloading', message: '正在连接更新源…', percent: 1, downloadedBytes: 0, totalBytes: null });
    let lastReportedAt = 0;
    const download = await downloadFromSources(
      sources,
      archivePath,
      status.sha256,
      (attempt, total) => setUpdateProgress(jobId, {
        stage: 'downloading',
        message: total > 1 ? `正在连接更新源（${attempt + 1}/${total}）…` : '正在下载更新包…',
        percent: 1,
        downloadedBytes: 0,
        totalBytes: null,
      }),
      (downloadedBytes, totalBytes) => {
        const now = Date.now();
        if (now - lastReportedAt < 120 && downloadedBytes !== totalBytes) return;
        lastReportedAt = now;
        const percent = totalBytes ? Math.min(92, Math.max(1, Math.round((downloadedBytes / totalBytes) * 92))) : null;
        setUpdateProgress(jobId, {
          stage: 'downloading',
          message: totalBytes ? `正在下载更新包… ${formatBytes(downloadedBytes)} / ${formatBytes(totalBytes)}` : `正在下载更新包… ${formatBytes(downloadedBytes)}`,
          percent,
          downloadedBytes,
          totalBytes,
        });
      },
      new Set([status.packageUrl, status.packageUrl ? githubArchiveFallback(status.packageUrl) : undefined].filter(Boolean) as string[]),
    );
    setUpdateProgress(jobId, { stage: 'verifying', message: '正在校验更新包完整性…', percent: 96, downloadedBytes: download.bytes, totalBytes: download.bytes });
    await writeFile(metadataPath, JSON.stringify({
      format: 'sanmao-local-update',
      version: status.latestVersion,
      releaseUrl: status.releaseUrl,
      archive: archivePath,
      bytes: download.bytes,
      sha256: download.sha256,
      log: logPath,
      createdAt: new Date().toISOString(),
    }, null, 2), 'utf8');

    setUpdateProgress(jobId, { stage: 'starting', message: '更新包已校验，正在启动更新程序…', percent: 98 });
    const child = spawn(updaterCommand(), updaterArguments(updaterPath, archivePath, root, status.latestVersion, logPath, port, progressFilePath, operationToken), {
      cwd: root,
      detached: process.platform !== 'win32',
      stdio: 'ignore',
      windowsHide: true,
    });
    await waitForUpdaterSpawn(child);
    updaterSpawned = true;
    await waitForUpdaterHandshake(logPath);
    child.unref();
    // The detached updater owns the terminal progress state. Its initial
    // handshake only proves that it started; it may still fail while backing
    // up files, rebuilding, or waiting for the new service to become ready.
    return { started: true, version: status.latestVersion, port };
  } catch (error) {
    setUpdateProgress(jobId, {
      stage: 'failed',
      message: '更新失败，已尝试多个更新源，请检查网络后重试',
      error: error instanceof Error ? error.message : '本地更新失败',
    });
    await rm(archivePath, { force: true }).catch(() => undefined);
    await rm(updaterPath, { force: true }).catch(() => undefined);
    await rm(metadataPath, { force: true }).catch(() => undefined);
    if (!updaterSpawned) {
      if (operationToken) await removeOwnedRuntimeOperationLock(operationToken);
      await cancelRuntimeDrain(jobId);
    }
    throw error;
  }
}

/** Start the update without holding the HTTP request open during download/restart. */
export async function startLocalUpdate(status: UpdateStatus, options: Omit<LocalUpdateOptions, 'jobId'> = {}) {
  const job = createUpdateJob(status.latestVersion || 'unknown');
  const operation = await acquireRuntimeOperationLock('update', job.jobId, job.jobId);
  if (!operation) {
    setUpdateProgress(job.jobId, { stage: 'failed', message: '已有重启或更新任务正在进行', error: '请稍候再试' });
    throw new LocalUpdateBusyError('已有重启或更新任务正在进行，请稍候再试');
  }
  const drain = await beginRuntimeDrain(job.jobId);
  if (!drain) {
    await removeOwnedRuntimeOperationLock(operation.token);
    setUpdateProgress(job.jobId, { stage: 'failed', message: '已有重启或更新任务正在进行', error: '请稍候再试' });
    throw new LocalUpdateBusyError('已有重启或更新任务正在进行，请稍候再试');
  }
  if (drain.activeRequests > 0) {
    await cancelRuntimeDrain(job.jobId);
    await removeOwnedRuntimeOperationLock(operation.token);
    setUpdateProgress(job.jobId, { stage: 'failed', message: '当前有任务正在执行，请完成后再更新', error: `当前还有 ${drain.activeRequests} 个任务正在执行` });
    throw new LocalUpdateBusyError(`当前还有 ${drain.activeRequests} 个任务正在执行，请完成后再更新`);
  }
  const port = Number.isInteger(options.port) && Number(options.port) >= 1024 && Number(options.port) <= 65525
    ? Number(options.port)
    : 0;
  void runLocalUpdate(status, { ...options, port, jobId: job.jobId, operationToken: operation.token }).catch(() => undefined);
  return { started: true, jobId: job.jobId, version: status.latestVersion, port };
}
