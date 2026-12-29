import { appendFile, copyFile, mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { resolveStoredFileWithFallback } from './image-storage';
import type { MediaKind, ProviderPlatform, ReferenceImageRecord } from './types';
import type { GenerationSource } from './generation-source';
import { resolveLocalDataDir } from './data-paths';
import { serverWorkspaceRepository } from './repositories/server-workspace-repository';
import { projectResultStatus } from './task-result-projection';
import { videoTaskOutputUrls, videoTaskWait } from './video-task-output';
import { findVideoTasksByIds, type VideoTask } from './video-task-store';
import type { UpscaleRetryDisposition } from './upscale-task-retry-policy';
import type { CreativeReviewReport } from '@/packages/contracts/creative-review';
import type { ImageLayerSet } from '@/packages/contracts/creative';
import type { VideoTaskWait } from '@/packages/contracts/video-generation';

export type GenerationLog = {
  id: string;
  createdAt: string;
  status: 'pending' | 'success' | 'error';
  mode: 'generate' | 'edit' | 'upscale' | 'agent' | 'llm' | 'video' | 'audio';
  /** Distinguishes model conversations from media-generation tasks. */
  taskKind?: 'media' | 'llm';
  /** Stable cross-media label for future audio and other creative work. */
  mediaKind?: MediaKind;
  source?: GenerationSource;
  prompt: string;
  presetId?: string;
  presetName?: string;
  modelId?: string;
  /** User selection at submission time; modelId may later hold the resolved model. */
  requestedModelId?: string;
  modelName?: string;
  /** Voice requested by synchronous speech synthesis. */
  voice?: string;
  format?: string;
  outputFormat?: string;
  speed?: number;
  tier?: string;
  series?: string;
  providerName?: string;
  providerPlatform?: ProviderPlatform;
  imageTask?: 'RASTER_LAYERING' | 'SVG_LAYERING';
  resolution?: string;
  aspectRatio?: string;
  outputSize?: string;
  count?: number;
  durationMs?: number;
  providerDurationMs?: number;
  storageDurationMs?: number;
  imageCount?: number;
  imageSizeTier?: string;
  imageExpiresAt?: string;
  imageUrls?: string[];
  /** Layer assets parallel to imageUrls; absent entries are ordinary images. */
  imageLayerSets?: Array<ImageLayerSet | null>;
  /** Internal artifact evidence; chat responses should expose only actionable failures. */
  creativeReview?: CreativeReviewReport[];
  audioUrl?: string;
  audioDurationSeconds?: number;
  audioBillingMinutes?: number;
  /** Text returned by synchronous speech recognition. */
  textResult?: string;
  transcriptionSegments?: Array<{ start: number; end: number; text: string }>;
  sourceAudioName?: string;
  transcriptionLanguage?: string;
  transcriptionResponseFormat?: string;
  temperature?: number;
  storagePath?: string;
  storageError?: string;
  error?: string;
  angle?: Record<string, unknown>;
  references?: ReferenceImageRecord[];
  operation?: 'generate' | 'edit' | 'reference-generate' | 'extend';
  videoUrls?: string[];
  videoPath?: string;
  providerTaskId?: string;
  /** Read projection only. The video task repository owns the lifecycle. */
  videoWait?: VideoTaskWait;
  idempotencyKey?: string;
  costUsd?: number;
  errorCode?: string;
  /** UI projection only; the Upscale Task Repository remains authoritative. */
  retryDisposition?: UpscaleRetryDisposition;
  task?: string;
  llmCallCount?: number;
  /** Real provider-reported usage when the upstream response exposes it. */
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  responseChars?: number;
  webSearchStatus?: string;
  /** Successful native Search/Fetch HTTP requests; separate from model call count. */
  webSearchRequestCount?: number;
  /** Agent routing timing, kept separate from provider duration for diagnosis. */
  routeLane?: 'answer' | 'search' | 'action';
  routerMs?: number;
  intentClassifierModelId?: string;
  intentClassifierMs?: number;
  intentClassifierStatus?: 'used' | 'fallback' | 'unavailable';
  searchMs?: number;
  /** Browser-only execution counters; page content and tool arguments are excluded. */
  browserToolCallCount?: number;
  browserToolSuccessCount?: number;
  browserToolFailureCount?: number;
  browserToolDurationMs?: number;
  browserToolResultChars?: number;
  browserToolContextChars?: number;
  browserSnapshotCount?: number;
  browserSnapshotChars?: number;
  browserSnapshotTruncationCount?: number;
  browserSnapshotDuplicateCount?: number;
  browserSnapshotStateChanges?: number;
  browserSnapshotUnchangedCount?: number;
  projectId?: string;
  chatId?: string;
  canvasId?: string;
  nodeId?: string;
  taskId?: string;
};

const dataDir = resolveLocalDataDir();
const logPath = path.join(dataDir, 'generation-logs.jsonl');
/** 图片、视频、音频共用一套回收站，各自一个子目录。 */
const TRASH_KINDS = ['images', 'videos', 'audio'] as const;
type MediaTrashKind = (typeof TRASH_KINDS)[number];
function trashDirFor(kind: MediaTrashKind) { return path.join(dataDir, 'trash', kind); }
const LOG_ROTATION_BYTES = 10 * 1024 * 1024;
const TRASH_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
// The API routes allow long-running provider calls, but a task cannot remain
// pending forever when the process or client disappears before the final
// event is written. Reconcile those orphaned records when logs are read.
const STALE_PENDING_MS = 2 * 60 * 60 * 1000;

async function logFiles() {
  try {
    const names = (await readdir(dataDir)).filter((name) => /^generation-logs(?:-\d+)?\.jsonl$/.test(name)).sort();
    return names.map((name) => path.join(dataDir, name));
  } catch { return [logPath]; }
}

async function rotateLogIfNeeded() {
  try {
    if ((await stat(logPath)).size < LOG_ROTATION_BYTES) return;
    await rename(logPath, path.join(dataDir, `generation-logs-${Date.now()}.jsonl`));
  } catch { /* The next append will recreate the active log if needed. */ }
}

async function readAllGenerationLogs(): Promise<GenerationLog[]> {
  try {
    const merged = new Map<string, GenerationLog>();
    for (const file of await logFiles()) {
      let raw = '';
      try { raw = await readFile(file, 'utf8'); } catch { continue; }
      for (const line of raw.split('\n').filter(Boolean)) {
        try {
          const event = JSON.parse(line) as Partial<GenerationLog> & { id: string; createdAt?: string };
          const previous = merged.get(event.id);
          merged.set(event.id, { ...previous, ...event, createdAt: previous?.createdAt || event.createdAt || new Date().toISOString() } as GenerationLog);
        } catch { /* Ignore a damaged line and keep the remaining log usable. */ }
      }
    }
    return [...merged.values()];
  } catch {
    return [];
  }
}

export async function appendGenerationLog(log: Omit<GenerationLog, 'id' | 'createdAt'>) {
  await mkdir(dataDir, { recursive: true });
  await rotateLogIfNeeded();
  await appendFile(logPath, `${JSON.stringify({ ...log, id: randomUUID(), createdAt: new Date().toISOString() })}\n`, 'utf8');
}

export async function startGenerationLog(log: Omit<GenerationLog, 'id' | 'createdAt' | 'status'>, requestedId?: string) {
  const id = requestedId && /^[a-zA-Z0-9_-]{1,100}$/.test(requestedId) ? requestedId : randomUUID();
  await mkdir(dataDir, { recursive: true });
  await rotateLogIfNeeded();
  await appendFile(logPath, `${JSON.stringify({ ...log, id, createdAt: new Date().toISOString(), status: 'pending' })}\n`, 'utf8');
  return id;
}

export async function finishGenerationLog(id: string, patch: Partial<Omit<GenerationLog, 'id' | 'createdAt'>>) {
  await mkdir(dataDir, { recursive: true });
  await rotateLogIfNeeded();
  await appendFile(logPath, `${JSON.stringify({ ...patch, id })}\n`, 'utf8');
}

function staleGenerationLogPatch(log: GenerationLog, now: number) {
  return {
    status: 'error' as const,
    durationMs: Math.max(0, now - new Date(log.createdAt).getTime()),
    error: '任务超时或服务中断，未收到服务商完成回执',
    ...(log.mode === 'generate' || log.mode === 'edit' || log.mode === 'audio' || log.mode === 'upscale'
      ? { errorCode: 'provider_result_unconfirmed' }
      : {}),
  };
}

export type GenerationLogPage = {
  logs: GenerationLog[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
};

async function normalizedGenerationLogs(): Promise<GenerationLog[]> {
  const logs = (await readAllGenerationLogs()).map(normalizeCompletedMediaLog);
  const now = Date.now();
  const staleLogs = logs.filter((log) => !isVideoLog(log) && log.status === 'pending' && now - Date.parse(log.createdAt) > STALE_PENDING_MS);
  if (staleLogs.length) {
    await Promise.all(staleLogs.map((log) => finishGenerationLog(log.id, staleGenerationLogPatch(log, now)).catch(() => undefined)));
    const staleIds = new Set(staleLogs.map((log) => log.id));
    return logs.map((log): GenerationLog => staleIds.has(log.id) ? {
      ...log,
      ...staleGenerationLogPatch(log, now),
    } : log).reverse();
  }
  return logs.reverse();
}

function isVideoLog(log: GenerationLog) {
  return log.mode === 'video' || log.mediaKind === 'video';
}

function projectVideoGenerationLog(log: GenerationLog, task: VideoTask): GenerationLog {
  const providerTaskId = task.providerTaskId || log.providerTaskId;
  const urls = videoTaskOutputUrls(task);
  if (urls.length) return { ...log, providerTaskId, status: 'success', videoUrls: urls, error: undefined, errorCode: undefined };
  if (log.status === 'success') return log;
  const videoWait = videoTaskWait(task);
  if (videoWait) return { ...log, providerTaskId, status: 'pending', videoWait, durationMs: undefined, error: undefined, errorCode: undefined };
  if (task.status === 'cancelled') return { ...log, providerTaskId, status: 'error', errorCode: 'CANCELLED', error: '用户已取消' };
  if (task.status === 'failed') {
    return { ...log, providerTaskId, status: 'error', error: task.error || log.error, errorCode: task.errorCode || log.errorCode };
  }
  return log;
}

async function withVideoTaskSnapshots(logs: GenerationLog[]) {
  const taskKey = (log: GenerationLog) => log.taskId || log.id;
  const ids = new Set(logs.filter(isVideoLog).map(taskKey));
  const tasks = await findVideoTasksByIds(ids).catch(() => []);
  const byId = new Map(tasks.map((task) => [task.id, task]));
  return logs.map((log) => {
    const task = isVideoLog(log) ? byId.get(taskKey(log)) : undefined;
    return task ? projectVideoGenerationLog(log, task) : log;
  });
}

export async function listGenerationLogsPage(limit = 200, offset = 0): Promise<GenerationLogPage> {
  const pageLimit = Math.max(1, Math.floor(Number(limit) || 200));
  const pageOffset = Math.max(0, Math.floor(Number(offset) || 0));
  const logs = await normalizedGenerationLogs();
  const page = await withVideoTaskSnapshots(logs.slice(pageOffset, pageOffset + pageLimit));
  return {
    logs: page,
    total: logs.length,
    offset: pageOffset,
    limit: pageLimit,
    hasMore: pageOffset + page.length < logs.length,
  };
}

export async function listGenerationLogs(limit = 200, offset = 0): Promise<GenerationLog[]> {
  return (await listGenerationLogsPage(limit, offset)).logs;
}

function normalizeCompletedMediaLog(log: GenerationLog): GenerationLog {
  const outputUrls = [...(log.imageUrls || []), ...(log.videoUrls || []), ...(log.audioUrl ? [log.audioUrl] : [])];
  if (log.mode !== 'llm' && log.taskKind !== 'llm' && projectResultStatus(log.status, outputUrls) === 'success' && log.status !== 'success') {
    return { ...log, status: 'success', error: undefined };
  }
  return log;
}

/** Find the current record for a client task or provider task. */
export async function findGenerationLog(taskId: string): Promise<GenerationLog | undefined> {
  const normalized = String(taskId || '').trim();
  if (!normalized) return undefined;
  const logs = await normalizedGenerationLogs();
  const matches = await withVideoTaskSnapshots(logs.filter((log) => log.id === normalized || log.taskId === normalized || log.providerTaskId === normalized));
  // An Agent run writes one LLM log and one media log with the same taskId.
  // If the stream is interrupted after the provider accepted the image, the
  // LLM log may become `error` before the media log is finalized. Returning
  // that unrelated error makes the canvas mark a task failed even though the
  // provider result is about to arrive. Prefer the media lifecycle, then
  // terminal results, and only fall back to the LLM record when no media log
  // exists.
  const mediaMatches = matches.filter((log) => log.mode !== 'llm' && log.taskKind !== 'llm');
  const candidates = mediaMatches.length ? mediaMatches : matches;
  return candidates.find((log) => log.status === 'success' && (log.imageUrls?.length || log.videoUrls?.length || log.audioUrl))
    || candidates.find((log) => log.status === 'pending')
    || candidates.find((log) => log.status === 'error')
    || matches[0];
}

function storedFileFromUrl(url: string, storagePath?: string) {
  try {
    const parsed = new URL(url, 'http://sanmao.local');
    if (parsed.pathname !== '/api/storage/file') return null;
    const name = parsed.searchParams.get('name') || '';
    return name ? resolveStoredFileWithFallback(storagePath || '', name) : null;
  } catch {
    return null;
  }
}

type MediaReferences = Record<MediaTrashKind, Set<string>>;

/** Workspace fields can contain direct URLs, chat text, or asset-index storage keys. */
function collectStoredMediaNames(value: unknown, names: MediaReferences, key = '') {
  if (typeof value === 'string') {
    if (key === 'storageKey') {
      const match = value.replace(/\\/g, '/').match(/^(images|videos|audio)\/([^/]+)$/i);
      if (match) names[match[1].toLowerCase() as MediaTrashKind].add(match[2]);
    }
    for (const match of value.matchAll(/\/api\/storage\/(file|video|audio)\?[^\s"'`<>)}\]]+/g)) {
      try {
        const name = new URL(match[0].replace(/[.,!?;:]+$/, ''), 'http://sanmao.local').searchParams.get('name');
        const kind = match[1] === 'file' ? 'images' : match[1] === 'video' ? 'videos' : 'audio';
        if (name && !/[\\/]/.test(name)) names[kind].add(name);
      } catch {}
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStoredMediaNames(item, names);
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>)) {
    collectStoredMediaNames(childValue, names, childKey);
  }
}

async function referencedMediaNames(logs: readonly GenerationLog[] = []) {
  const names: MediaReferences = { images: new Set(), videos: new Set(), audio: new Set() };
  const workspace = await serverWorkspaceRepository.read();
  if (workspace) collectStoredMediaNames(workspace, names);
  for (const log of logs) collectStoredMediaNames(log, names);
  return names;
}

export async function purgeExpiredMediaTrash() {
  let references: MediaReferences | undefined;
  for (const kind of TRASH_KINDS) {
    const dir = trashDirFor(kind);
    try {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const file = path.join(dir, entry.name);
        if (Date.now() - (await stat(file)).mtimeMs <= TRASH_RETENTION_MS) continue;
        // A canvas may have synced after the task was removed. Recheck before permanent removal.
        const name = entry.name.replace(/^\d+-[a-f0-9-]{36}-/i, '');
        references ??= await referencedMediaNames();
        if (!references[kind].has(name)) await rm(file, { force: true });
      }
    } catch { /* 该类别还没有回收站目录时跳过。 */ }
  }
}

/** 删除素材时先进回收站（默认保留 7 天）；视频/音频此前是直接删除，删了找不回。 */
export async function moveMediaToTrash(file: string, kind: MediaTrashKind = 'images') {
  const references = await referencedMediaNames(kind === 'images' ? await readAllGenerationLogs() : []);
  if (references[kind].has(path.basename(file))) return false;
  return moveMediaFileToTrash(file, kind);
}

async function moveMediaFileToTrash(file: string, kind: MediaTrashKind) {
  const dir = trashDirFor(kind);
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, `${Date.now()}-${randomUUID()}-${path.basename(file)}`);
  try { await rename(file, target); } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'EXDEV') throw error;
    await copyFile(file, target);
    await rm(file, { force: true });
  }
  // A rename preserves an old file's mtime. Start the retention window at removal.
  const movedAt = new Date();
  await utimes(target, movedAt, movedAt);
  return true;
}

export async function cleanupGenerationLogs(options: { before?: Date; deleteImages?: boolean; dryRun?: boolean } = {}) {
  const allLogs = await readAllGenerationLogs();
  const cutoff = options.before?.getTime();
  const removedLogs = cutoff === undefined ? allLogs : allLogs.filter((log) => new Date(log.createdAt).getTime() < cutoff);
  const keptLogs = cutoff === undefined ? [] : allLogs.filter((log) => new Date(log.createdAt).getTime() >= cutoff);
  let deletedImages = 0;
  let preservedImages = 0;

  if (options.deleteImages) {
    const referencedNames = (await referencedMediaNames(keptLogs)).images;
    const files = new Set<string>();
    for (const log of removedLogs) for (const url of log.imageUrls || []) {
      const file = storedFileFromUrl(url, log.storagePath);
      if (file) files.add(file);
    }
    for (const file of files) {
      try { if (!(await stat(file)).isFile()) continue; } catch { continue; }
      if (referencedNames.has(path.basename(file))) { preservedImages += 1; continue; }
      if (options.dryRun) { deletedImages += 1; continue; }
      try { if (await moveMediaFileToTrash(file, 'images')) deletedImages += 1; } catch {}
    }
  }

  if (options.dryRun) return { removedLogs: removedLogs.length, deletedImages, preservedImages, dryRun: true };

  await mkdir(dataDir, { recursive: true });
  for (const file of await logFiles()) if (file !== logPath) await rm(file, { force: true });
  await writeFile(logPath, keptLogs.length ? `${keptLogs.map((log) => JSON.stringify(log)).join('\n')}\n` : '', 'utf8');
  await purgeExpiredMediaTrash();
  return { removedLogs: removedLogs.length, deletedImages, preservedImages, dryRun: false };
}
