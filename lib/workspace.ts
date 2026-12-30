'use client';

import {
  listChatSessions,
  replaceChatSessions,
} from './client-history';
import {
  clearCanvasDeletionTombstones,
  ensureCanvasStorage,
  readCanvasDeletionTombstones,
  readCanvasWorkspace,
  restoreCanvasWorkspace,
} from './canvas/storage';
import type { CanvasDeletionTombstones } from './canvas/storage';
import {
  WORKSPACE_CHANGE_EVENT,
  emitWorkspaceMutation,
  getWorkspaceMutationGeneration,
  hasWorkspaceDraftPending,
  withWorkspaceRestoreSuppressedAsync,
} from './workspace-events';
import {
  WORKSPACE_SCHEMA_VERSION,
  type WorkspaceSnapshot,
} from './workspace-types';
import {
  validateWorkspaceShape,
  workspaceContentSignature,
  workspaceHasData,
} from './workspace-format';
import { readWorkspaceContext } from './workspace-context';
import { createClientUuid } from './client-id';
import { assetRepository } from './repositories/asset-repository';

const META_KEY = 'sanmao.workspace.sync.meta.v1';
const CLIENT_ID_KEY = 'sanmao.workspace.client-id.v1';
const SYNC_INTERVAL_MS = 5000;
const SYNC_DEBOUNCE_MS = 700;
const CONFLICT_RETRY_MS = 2000;
const MAX_WORKSPACE_BYTES = 80 * 1024 * 1024;

export const WORKSPACE_PREFERENCE_KEYS = [
  'sanmao-theme',
  'sanmao-success-sound',
  'sanmao-agent-web-mode',
  'sanmao-agent-web-search',
  'sanmao-history-page-size',
  'sanmao-generate-settings',
  'sanmao-generate-tasks',
  'sanmao-creation-defaults-v2',
  'sanmao-model-preferences',
  'sanmao-angle-settings',
  'sanmao.canvas.settings',
  'sanmao.canvas.topbar.collapsed',
  'sanmao.canvas.deck.collapsed',
  'sanmao.canvas.minimap.collapsed.v2',
] as const;

export type WorkspaceSyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error' | 'conflict' | 'unauthorized';

type WorkspaceMeta = {
  clientId: string;
  localUpdatedAt: number;
  serverUpdatedAt: number;
  pending: boolean;
  revision?: number;
  contentHash?: string;
  contentSignature?: string;
};

type WorkspaceSyncOptions = {
  paused?: () => boolean;
  onStatus?: (status: WorkspaceSyncStatus) => void;
  /** Already committed to the repositories. Observers only project these rows into their UI. */
  onRestored?: (snapshot: WorkspaceSnapshot) => void;
};

type WorkspaceServerResponse = {
  workspace?: WorkspaceSnapshot | null;
  updatedAt?: number | null;
  revision?: number;
  contentHash?: string | null;
};

type WorkspaceMetadataResponse = {
  updatedAt?: number | null;
  revision?: number;
};

class WorkspaceResponseError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

function syncFailureStatus(error: unknown): WorkspaceSyncStatus {
  if (error instanceof WorkspaceResponseError && error.status === 401) return 'unauthorized';
  if (error instanceof WorkspaceResponseError && error.status === 0) return 'offline';
  return 'error';
}

class WorkspaceConflictError extends Error {
  readonly code = 'WORKSPACE_CONFLICT';
}

let syncOwner: symbol | null = null;
let bootstrapPromise: Promise<{ offline: boolean }> | null = null;
// This is sync bookkeeping, never a second document owner. Events are counted
// even before bootstrap / the sync listener is mounted.
let acknowledgedMutationGeneration = 0;
let explicitRestoreGeneration = 0;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function readMeta(): WorkspaceMeta | null {
  if (typeof window === 'undefined') return null;
  try {
    const value = JSON.parse(window.localStorage.getItem(META_KEY) || 'null');
    if (!isObject(value) || typeof value.clientId !== 'string') return null;
    return {
      clientId: value.clientId,
      localUpdatedAt: Number(value.localUpdatedAt) || 0,
      serverUpdatedAt: Number(value.serverUpdatedAt) || 0,
      pending: Boolean(value.pending),
      revision: Number.isInteger(Number(value.revision)) ? Math.max(0, Number(value.revision)) : 0,
      contentHash: typeof value.contentHash === 'string' ? value.contentHash : undefined,
      contentSignature: typeof value.contentSignature === 'string' ? value.contentSignature : undefined,
    };
  } catch { return null; }
}

function clientId() {
  if (typeof window === 'undefined') return 'server';
  try {
    const existing = window.localStorage.getItem(CLIENT_ID_KEY);
    if (existing) return existing;
    const value = createClientUuid();
    window.localStorage.setItem(CLIENT_ID_KEY, value);
    return value;
  } catch { return `browser-${Date.now().toString(36)}`; }
}

function writeMeta(value: WorkspaceMeta) {
  try { window.localStorage.setItem(META_KEY, JSON.stringify(value)); } catch {}
}

function currentWorkspaceMeta(): WorkspaceMeta {
  const meta = readMeta() || { clientId: clientId(), localUpdatedAt: 0, serverUpdatedAt: 0, pending: false, revision: 0 };
  if (getWorkspaceMutationGeneration() !== acknowledgedMutationGeneration || hasWorkspaceDraftPending()) {
    if (!meta.pending) {
      const dirty = { ...meta, localUpdatedAt: Math.max(meta.localUpdatedAt, Date.now()), pending: true };
      writeMeta(dirty);
      return dirty;
    }
  }
  return meta;
}

function captureLocalState() {
  const persisted = localPersistedSignature();
  return { generation: getWorkspaceMutationGeneration(), meta: JSON.stringify(readMeta()), persisted };
}

function localPersistedSignature() {
  return JSON.stringify({ canvas: readCanvasWorkspace(), preferences: readPreferences() });
}

function localStateChanged(state: ReturnType<typeof captureLocalState>) {
  return hasWorkspaceDraftPending()
    || state.generation !== getWorkspaceMutationGeneration()
    || state.meta !== JSON.stringify(readMeta())
    || state.persisted !== localPersistedSignature();
}

function preserveLocalChanges(state: ReturnType<typeof captureLocalState>) {
  const meta = currentWorkspaceMeta();
  if (!meta.pending && state.persisted !== localPersistedSignature()) {
    writeMeta({ ...meta, localUpdatedAt: Math.max(meta.localUpdatedAt, Date.now()), pending: true });
  }
}

function readPreferences() {
  const preferences: Record<string, string> = {};
  for (const key of WORKSPACE_PREFERENCE_KEYS) {
    try {
      const value = window.localStorage.getItem(key);
      if (value !== null) preferences[key] = value;
    } catch {}
  }
  return preferences;
}

/**
 * New browsers create an empty canvas before bootstrap. Older LAN clients
 * marked it pending even on a failed GET. It is not user content, so it is
 * safe to replace it with the server snapshot when no sync baseline exists.
 * Browser preferences are intentionally excluded: a fresh client can have
 * theme/model settings before its first workspace request, but those settings
 * do not turn an empty canvas into user content.
 */
function isInitialCanvasPlaceholder(snapshot: WorkspaceSnapshot, meta: WorkspaceMeta) {
  if ((meta.revision ?? 0) !== 0 || meta.serverUpdatedAt !== 0 || meta.contentSignature) return false;
  if (snapshot.gallery.length || snapshot.chatSessions.length || snapshot.assetIndex.length) return false;
  if (snapshot.assetCollections.some((item) => !item.builtin)) return false;
  if (Object.keys(snapshot.canvas.ui).length || snapshot.canvas.projects.length !== 1) return false;
  if (snapshot.canvas.creativeProjects?.some((item) => item.brief || item.versions?.length || item.referenceAssetIds?.length)) return false;
  const project = snapshot.canvas.projects[0];
  const document = snapshot.canvas.documents[project.id];
  return snapshot.canvas.activeId === project.id
    && Boolean(document)
    && document.nodes.length === 0
    && document.edges.length === 0
    && document.groups.length === 0;
}

type WorkspaceRow = {
  id: string;
  createdAt?: number;
  updatedAt?: number;
};

function workspaceRowTimestamp(row: WorkspaceRow) {
  return Math.max(Number(row.updatedAt) || 0, Number(row.createdAt) || 0);
}

/** Merge independent workspace records without dropping data from either client. */
function mergeWorkspaceRows<T extends WorkspaceRow>(local: readonly T[], remote: readonly T[]) {
  const rows = new Map(remote.map((row) => [row.id, row] as const));
  for (const row of local) {
    const current = rows.get(row.id);
    if (!current || workspaceRowTimestamp(row) >= workspaceRowTimestamp(current)) rows.set(row.id, row);
  }
  return [...rows.values()].sort((left, right) => workspaceRowTimestamp(right) - workspaceRowTimestamp(left));
}

type WorkspaceCreativeProject = NonNullable<WorkspaceSnapshot['canvas']['creativeProjects']>[number];

function mergeCreativeProjects(local: readonly WorkspaceCreativeProject[], remote: readonly WorkspaceCreativeProject[]) {
  const projects = mergeWorkspaceRows(local, remote);
  return projects.map((project) => {
    const localProject = local.find((item) => item.id === project.id);
    const remoteProject = remote.find((item) => item.id === project.id);
    const versions = mergeWorkspaceRows(localProject?.versions || [], remoteProject?.versions || []);
    return versions.length ? { ...project, versions } : project;
  });
}

type WorkspaceCanvasDocument = WorkspaceSnapshot['canvas']['documents'][string];

function canvasDocumentHasData(document: WorkspaceCanvasDocument | undefined) {
  return Boolean(document && (document.nodes.length || document.edges.length || document.groups.length));
}

function mergeCanvasRows<T extends WorkspaceRow>(
  local: readonly T[],
  remote: readonly T[],
  localWins: boolean,
  deletedIds: readonly string[] = [],
) {
  const rows = new Map(remote.map((row) => [row.id, row] as const));
  if (deletedIds.length) {
    const deleted = new Set(deletedIds);
    for (const id of deleted) {
      if (!local.some((row) => row.id === id)) rows.delete(id);
    }
  }
  for (const row of local) {
    if (!rows.has(row.id) || localWins) rows.set(row.id, row);
  }
  return [...rows.values()];
}

function mergeCanvasDocuments(
  local: WorkspaceCanvasDocument | undefined,
  remote: WorkspaceCanvasDocument | undefined,
  localWins: boolean,
  deleted?: CanvasDeletionTombstones[string],
) {
  if (!local) return remote;
  if (!remote) return local;
  const base = localWins ? local : remote;
  return {
    ...base,
    nodes: mergeCanvasRows(local.nodes, remote.nodes, localWins, deleted?.nodes),
    edges: mergeCanvasRows(local.edges, remote.edges, localWins, deleted?.edges),
    groups: mergeCanvasRows(local.groups, remote.groups, localWins, deleted?.groups),
  };
}

function selectMergedActiveProject(
  local: WorkspaceSnapshot,
  remote: WorkspaceSnapshot,
  projects: readonly WorkspaceSnapshot['canvas']['projects'][number][],
) {
  const projectIds = new Set(projects.map((project) => project.id));
  const localActive = local.canvas.activeId && projectIds.has(local.canvas.activeId) ? local.canvas.activeId : null;
  const remoteActive = remote.canvas.activeId && projectIds.has(remote.canvas.activeId) ? remote.canvas.activeId : null;
  if (localActive && canvasDocumentHasData(local.canvas.documents[localActive])) return localActive;
  if (remoteActive && canvasDocumentHasData(remote.canvas.documents[remoteActive])) return remoteActive;
  const candidates = [localActive, remoteActive].filter((id, index, values): id is string => Boolean(id) && values.indexOf(id) === index);
  candidates.sort((left, right) => {
    const leftProject = projects.find((project) => project.id === left);
    const rightProject = projects.find((project) => project.id === right);
    return workspaceRowTimestamp(rightProject || { id: right }) - workspaceRowTimestamp(leftProject || { id: left });
  });
  return candidates[0] || projects[0]?.id || null;
}

/**
 * Rebase a stale browser snapshot onto the current shared workspace. Canvas
 * projects are the conflict unit: newer project rows win, while unrelated
 * projects and history records are retained from both sides.
 */
export function mergeWorkspaceSnapshots(
  local: WorkspaceSnapshot,
  remote: WorkspaceSnapshot,
  deletionTombstones: CanvasDeletionTombstones = {},
): WorkspaceSnapshot {
  const projects = mergeWorkspaceRows(local.canvas.projects, remote.canvas.projects).map(project => ({ ...project }));
  const documents = Object.fromEntries(projects.flatMap((project) => {
    const localProject = local.canvas.projects.find((item) => item.id === project.id);
    const remoteProject = remote.canvas.projects.find((item) => item.id === project.id);
    const localDocument = local.canvas.documents[project.id];
    const remoteDocument = remote.canvas.documents[project.id];
    // An older full-workspace draft must not resurrect rows deleted in a live room.
    if (remoteProject && remoteDocument && (remoteProject.collaborationRevision || 0) > (localProject?.collaborationRevision || 0)) {
      project.collaborationRevision = remoteProject.collaborationRevision;
      return [[project.id, { ...remoteDocument, camera: localDocument?.camera ?? remoteDocument.camera }] as const];
    }
    const localWins = Boolean(localProject && (!remoteProject || workspaceRowTimestamp(localProject) >= workspaceRowTimestamp(remoteProject)));
    const document = mergeCanvasDocuments(localDocument, remoteDocument, localWins, deletionTombstones[project.id]);
    return document ? [[project.id, document] as const] : [];
  }));
  const activeId = selectMergedActiveProject(local, remote, projects);
  return {
    schemaVersion: local.schemaVersion,
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
    clientId: local.clientId,
    canvas: {
      projects,
      activeId,
      documents,
      ui: { ...remote.canvas.ui, ...local.canvas.ui },
      creativeProjects: mergeCreativeProjects(local.canvas.creativeProjects || [], remote.canvas.creativeProjects || []),
    },
    gallery: mergeWorkspaceRows(local.gallery, remote.gallery),
    chatSessions: mergeWorkspaceRows(local.chatSessions, remote.chatSessions),
    assetIndex: mergeWorkspaceRows(local.assetIndex, remote.assetIndex),
    assetCollections: mergeWorkspaceRows(local.assetCollections, remote.assetCollections),
    preferences: { ...remote.preferences, ...local.preferences },
  };
}

export async function collectWorkspaceSnapshot(updatedAt = Date.now()): Promise<WorkspaceSnapshot> {
  await ensureCanvasStorage();
  const [gallery, chatSessions, assetIndex, assetCollections] = await Promise.all([
    assetRepository.listGallery(),
    listChatSessions(),
    assetRepository.listIndex(),
    assetRepository.listCollections(),
  ]);
  const legacyChatProjectId = readWorkspaceContext().creativeProjectId;
  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    updatedAt,
    clientId: clientId(),
    canvas: readCanvasWorkspace(),
    gallery,
    chatSessions: chatSessions.map((session) => session.projectId ? session : { ...session, projectId: legacyChatProjectId }),
    assetIndex,
    assetCollections,
    preferences: readPreferences(),
  };
}

async function fetchWorkspace(path: string, init: RequestInit) {
  try {
    return await fetch(path, init);
  } catch (error) {
    // A slow full save or a local storage TypeError does not prove the host is down.
    if (error instanceof TypeError || (init.signal?.aborted && path.includes('?meta=1'))) {
      throw new WorkspaceResponseError('无法连接工作区主机', 0);
    }
    throw error;
  }
}

async function requestWorkspace(method: 'GET' | 'PUT', workspace?: WorkspaceSnapshot, keepalive = false, expectedRevision?: number) {
  const controller = new AbortController();
  // Metadata checks stay short; full snapshots can legitimately be large on
  // workspaces with image history and should not be treated as failed after
  // the old five-second UI timeout.
  const timeoutMs = method === 'PUT' ? 45_000 : 30_000;
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const payload = workspace && expectedRevision !== undefined ? { workspace, expectedRevision } : workspace ? { workspace } : undefined;
    const body = payload ? JSON.stringify(payload) : undefined;
    if (body && new TextEncoder().encode(body).byteLength > MAX_WORKSPACE_BYTES) throw new Error('工作区数据超过 80MB，暂时无法同步');
    const response = await fetchWorkspace('/api/workspace', {
      method,
      cache: 'no-store',
      signal: controller.signal,
      keepalive,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body,
    });
    const data = await response.json().catch(() => ({})) as WorkspaceServerResponse & { error?: string; code?: string };
    if (!response.ok && (data.code === 'WORKSPACE_CONFLICT' || response.status === 409)) throw new WorkspaceConflictError(data.error || '工作区已被其他窗口更新，请刷新后再保存');
    if (!response.ok) throw new WorkspaceResponseError(data.error || '读取工作区失败', response.status);
    return data;
  } finally { window.clearTimeout(timeoutId); }
}

async function requestWorkspaceMetadata() {
  const data = await requestWorkspaceMetadataInternal();
  return {
    updatedAt: Number(data.updatedAt || 0),
    revision: Number(data.revision || 0),
  };
}

async function requestWorkspaceMetadataInternal(): Promise<WorkspaceMetadataResponse> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetchWorkspace('/api/workspace?meta=1', {
      cache: 'no-store',
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({})) as WorkspaceMetadataResponse & { error?: string };
    if (!response.ok) throw new WorkspaceResponseError(data.error || '读取工作区元数据失败', response.status);
    return data;
  } finally { window.clearTimeout(timeoutId); }
}

export async function restoreWorkspaceSnapshot(snapshot: WorkspaceSnapshot) {
  await ensureCanvasStorage();
  // Explicit backup restore is replacement, even if the old editor is dirty.
  // Invalidate any automatic GET/PUT still awaiting a response.
  explicitRestoreGeneration += 1;
  emitWorkspaceMutation();
  await restoreWorkspaceSnapshotInternal(snapshot, readMeta()?.revision ?? 0);
}

async function restoreWorkspaceSnapshotInternal(
  snapshot: WorkspaceSnapshot,
  revision = 0,
  contentHash?: string,
  automaticState?: ReturnType<typeof captureLocalState>,
  stopped = () => false,
  allowRevisionRewindFrom?: number,
) {
  const generation = getWorkspaceMutationGeneration();
  const restoreGeneration = explicitRestoreGeneration;
  const revisionIsRestorable = () => {
    const currentRevision = readMeta()?.revision ?? 0;
    return currentRevision <= revision || currentRevision === allowRevisionRewindFrom;
  };
  const restoreCanvas = async (canWrite?: () => boolean) => {
    if (!await restoreCanvasWorkspace(snapshot.canvas, canWrite)) throw new Error('恢复画布失败');
  };
  return withWorkspaceRestoreSuppressedAsync(async () => {
    // Explicit backup replacement keeps its existing semantics. Automatic sync
    // must leave the editor's optimistic-save baseline untouched during I/O.
    if (!automaticState) await restoreCanvas();
    const canWrite = automaticState ? () => !localStateChanged(automaticState) && !stopped()
      && restoreGeneration === explicitRestoreGeneration && revisionIsRestorable() : undefined;
    await assetRepository.replaceGallery(snapshot.gallery, canWrite);
    await replaceChatSessions(snapshot.chatSessions, canWrite);
    await assetRepository.replaceIndex(snapshot.assetIndex, canWrite);
    await assetRepository.saveCollections(snapshot.assetCollections, canWrite);
    if (automaticState && (localStateChanged(automaticState) || stopped())) {
      preserveLocalChanges(automaticState);
      return false;
    }
    const current = readMeta();
    const changed = generation !== getWorkspaceMutationGeneration() || hasWorkspaceDraftPending();
    if (restoreGeneration !== explicitRestoreGeneration || !revisionIsRestorable()) {
      if (changed && current) writeMeta({ ...current, pending: true });
      return false;
    }
    // No await between this guard, canvas replacement and baseline metadata.
    if (automaticState) {
      try {
        await restoreCanvas(canWrite);
      } catch {
        preserveLocalChanges(automaticState);
        return false;
      }
    }
    for (const key of WORKSPACE_PREFERENCE_KEYS) {
      try { window.localStorage.removeItem(key); } catch {}
    }
    for (const [key, value] of Object.entries(snapshot.preferences)) {
      if (!(WORKSPACE_PREFERENCE_KEYS as readonly string[]).includes(key) || typeof value !== 'string') continue;
      try { window.localStorage.setItem(key, value); } catch {}
    }
    // A restored snapshot is the new baseline. Without resetting this
    // metadata, a stale pre-restore browser cache can win the next bootstrap
    // comparison and overwrite the freshly restored server workspace.
    writeMeta({
      clientId: clientId(),
      localUpdatedAt: changed ? Math.max(current?.localUpdatedAt || 0, Date.now()) : snapshot.updatedAt,
      serverUpdatedAt: snapshot.updatedAt,
      revision,
      contentHash,
      pending: changed,
      contentSignature: workspaceContentSignature(snapshot),
    });
    if (!changed) await clearCanvasDeletionTombstones();
    acknowledgedMutationGeneration = generation;
    return !changed;
  });
}

async function saveWorkspace(snapshot: WorkspaceSnapshot, meta: WorkspaceMeta, generation: number, keepalive = false) {
  const restoreGeneration = explicitRestoreGeneration;
  writeMeta({ ...meta, localUpdatedAt: snapshot.updatedAt, pending: true });
  const data = await requestWorkspace('PUT', snapshot, keepalive, meta.revision ?? 0);
  const serverUpdatedAt = Number(data.updatedAt || snapshot.updatedAt);
  const revision = Number(data.revision ?? (meta.revision ?? 0) + 1);
  const current = readMeta() || meta;
  // A backup restore or another tab may have advanced the baseline meanwhile.
  // Never roll that baseline back to this PUT's response.
  if (restoreGeneration !== explicitRestoreGeneration || (current.revision ?? 0) > revision) return false;
  const pending = generation !== getWorkspaceMutationGeneration()
    || hasWorkspaceDraftPending()
    || current.localUpdatedAt !== snapshot.updatedAt;
  writeMeta({
    ...current,
    clientId: snapshot.clientId,
    serverUpdatedAt,
    revision,
    contentHash: data.contentHash || undefined,
    pending,
    contentSignature: workspaceContentSignature(snapshot),
  });
  if (!pending) await clearCanvasDeletionTombstones();
  acknowledgedMutationGeneration = generation;
  return !pending;
}

async function rebaseWorkspaceAfterConflict(
  local: WorkspaceSnapshot,
  state: ReturnType<typeof captureLocalState>,
  keepalive: boolean,
) {
  const server = await requestWorkspace('GET');
  const remote = server.workspace ? validateWorkspaceShape(server.workspace) as unknown as WorkspaceSnapshot : null;
  const revision = Number(server.revision ?? 0);
  const localMeta = readMeta() || currentWorkspaceMeta();
  if (!remote && revision === 0) {
    if (localStateChanged(state)) {
      preserveLocalChanges(state);
      return { synced: false, restored: undefined };
    }
    // A missing server snapshot has no competing data; re-establish the CAS baseline at zero.
    const baseline = readMeta() || currentWorkspaceMeta();
    const synced = await saveWorkspace(local, {
      ...baseline,
      serverUpdatedAt: 0,
      revision: 0,
      contentHash: undefined,
      pending: true,
    }, state.generation, keepalive);
    return { synced, restored: undefined };
  }
  if (remote && revision < (localMeta.revision ?? 0) && localMeta.pending) {
    if (localStateChanged(state)) {
      preserveLocalChanges(state);
      return { synced: false, restored: undefined };
    }
    const merged = mergeWorkspaceSnapshots(local, remote, readCanvasDeletionTombstones());
    const restored = await restoreWorkspaceSnapshotInternal(
      merged,
      revision,
      server.contentHash || undefined,
      state,
      () => false,
      localMeta.revision ?? 0,
    );
    if (!restored) return { synced: false, restored: undefined };
    const baseline = readMeta() || currentWorkspaceMeta();
    const synced = await saveWorkspace(merged, { ...baseline, revision, pending: true }, state.generation, keepalive);
    return { synced, restored: merged };
  }
  if (!remote || revision < (localMeta.revision ?? 0)) {
    throw new WorkspaceConflictError('工作区版本变化过快，请刷新后再保存');
  }
  if (localStateChanged(state)) {
    preserveLocalChanges(state);
    return { synced: false, restored: undefined };
  }
  const merged = mergeWorkspaceSnapshots(local, remote, readCanvasDeletionTombstones());
  const restored = await restoreWorkspaceSnapshotInternal(
    merged,
    revision,
    server.contentHash || undefined,
    state,
  );
  if (!restored) return { synced: false, restored: undefined };
  const baseline = readMeta() || currentWorkspaceMeta();
  const synced = await saveWorkspace(merged, {
    ...baseline,
    revision,
    serverUpdatedAt: Number(server.updatedAt || remote.updatedAt),
    pending: true,
  }, state.generation, keepalive);
  return { synced, restored: merged };
}

async function uploadLocalWorkspace(keepalive = false, onRestored?: WorkspaceSyncOptions['onRestored']) {
  const meta = currentWorkspaceMeta();
  if (hasWorkspaceDraftPending()) return false;
  const state = captureLocalState();
  const local = await collectWorkspaceSnapshot(Math.max(meta.localUpdatedAt, Date.now()));
  if (localStateChanged(state)) { preserveLocalChanges(state); return false; }
  // Older browsers can already have an empty pending record. Page hide skips
  // reconciliation, so never let that path send the placeholder before a GET.
  if (keepalive && isInitialCanvasPlaceholder(local, meta)) return false;
  try {
    return await saveWorkspace(local, meta, state.generation, keepalive);
  } catch (error) {
    if (!(error instanceof WorkspaceConflictError)) throw error;
    // saveWorkspace marked this PUT pending. Keep the generation and persisted
    // signature of the sent snapshot so a 409 cannot rebase over newer edits.
    const conflictState = { ...state, meta: JSON.stringify(readMeta()) };
    if (localStateChanged(conflictState)) return false;
    const result = await rebaseWorkspaceAfterConflict(local, conflictState, keepalive);
    if (result.synced && result.restored && !hasWorkspaceDraftPending() && state.generation === getWorkspaceMutationGeneration()) {
      onRestored?.(result.restored);
    }
    return result.synced;
  }
}

/** Reconciles the browser cache with the local service before the page renders its data. */
export async function bootstrapWorkspace() {
  if (bootstrapPromise) return bootstrapPromise;
  bootstrapPromise = bootstrapWorkspaceInternal();
  try {
    return await bootstrapPromise;
  } finally {
    bootstrapPromise = null;
  }
}

async function bootstrapWorkspaceInternal() {
  try {
    await reconcileWorkspace();
    return { offline: false };
  } catch {
    const local = await collectWorkspaceSnapshot().catch(() => null);
    const currentMeta = currentWorkspaceMeta();
    writeMeta({
      ...currentMeta,
      clientId: local?.clientId || currentMeta.clientId,
      pending: currentMeta.pending || Boolean(local && workspaceHasData(local) && !isInitialCanvasPlaceholder(local, currentMeta)),
    });
    return { offline: true };
  }
}

/** Automatic sync only replaces a stable, persisted local baseline. */
async function reconcileWorkspace(onRestored?: WorkspaceSyncOptions['onRestored'], stopped = () => false, onSyncing?: () => void) {
  await ensureCanvasStorage();
  const meta = currentWorkspaceMeta();
  if (hasWorkspaceDraftPending() || stopped()) return false;
  const state = captureLocalState();
  const metadata = await requestWorkspaceMetadata();
  if (localStateChanged(state) || stopped()) { preserveLocalChanges(state); return false; }

  const local = await collectWorkspaceSnapshot();
  if (localStateChanged(state) || stopped()) { preserveLocalChanges(state); return false; }
  // A pending snapshot belongs to the revision it was edited against. Reading
  // a fresh remote revision must never turn a CAS conflict into an overwrite.
  // The one exception is the pre-bootstrap placeholder written by older LAN
  // clients; it has no baseline or user data and must be replaced by GET.
  if (meta.pending && !isInitialCanvasPlaceholder(local, meta)) {
    onSyncing?.();
    return uploadLocalWorkspace(false, onRestored);
  }
  if (meta.contentSignature && meta.contentSignature !== workspaceContentSignature(local)) {
    writeMeta({ ...meta, localUpdatedAt: Date.now(), pending: true });
    onSyncing?.();
    return uploadLocalWorkspace(false, onRestored);
  }
  // Collect even on metadata-only polls: preferences or another tab can change
  // the persisted cache without delivering this tab's workspace event.
  if (meta.contentSignature && meta.serverUpdatedAt === metadata.updatedAt && (meta.revision ?? 0) === metadata.revision) return true;

  onSyncing?.();
  const server = await requestWorkspace('GET');
  if (localStateChanged(state) || stopped()) {
    preserveLocalChanges(state);
    return false;
  }
  const remote = server.workspace ? validateWorkspaceShape(server.workspace) as unknown as WorkspaceSnapshot : null;
  const revision = Number(server.revision ?? 0);
  if (revision < metadata.revision || revision < (meta.revision ?? 0)) return false;
  if (remote) {
    const restored = await restoreWorkspaceSnapshotInternal(remote, revision, server.contentHash || undefined, state, stopped);
    // Core edits during asynchronous history restore stay in the editor. Do
    // not reload its document over those edits via the UI restore callback.
    if (restored && !stopped() && !hasWorkspaceDraftPending() && state.generation === getWorkspaceMutationGeneration()) onRestored?.(remote);
    return restored && !currentWorkspaceMeta().pending;
  }
  if (workspaceHasData(local)) {
    onSyncing?.();
    return uploadLocalWorkspace(false, onRestored);
  }
  writeMeta({ ...meta, revision, pending: false });
  acknowledgedMutationGeneration = state.generation;
  return true;
}

export function startWorkspaceSync(options: WorkspaceSyncOptions = {}) {
  if (typeof window === 'undefined' || syncOwner) return Object.assign(() => {}, { retry: () => {} });
  const owner = Symbol('workspace-sync');
  syncOwner = owner;
  let stopped = false;
  let timer: number | null = null;
  let retryTimer: number | null = null;
  let syncing = false;
  let conflictRetryAttempt = 0;
  let reportedStatus: WorkspaceSyncStatus | undefined;
  const setStatus = (status: WorkspaceSyncStatus) => {
    if (reportedStatus === status) return;
    reportedStatus = status;
    options.onStatus?.(status);
  };
  const publishRestored = (snapshot: WorkspaceSnapshot) => {
    if (!stopped) options.onRestored?.(snapshot);
  };
  const reportActivity = () => {
    // An autosave must not dismiss an open sign-in form or a recovery action.
    if (!reportedStatus || reportedStatus === 'idle' || reportedStatus === 'synced') setStatus('syncing');
  };
  const scheduleConflictRetry = () => {
    if (stopped) return;
    if (retryTimer) window.clearTimeout(retryTimer);
    const delay = Math.min(30_000, CONFLICT_RETRY_MS * 2 ** Math.min(conflictRetryAttempt, 4));
    conflictRetryAttempt = Math.min(conflictRetryAttempt + 1, 4);
    retryTimer = window.setTimeout(() => {
      retryTimer = null;
      void reconcile();
    }, delay);
  };

  const reconcile = async () => {
    if (stopped || syncing || options.paused?.()) return;
    if (retryTimer) window.clearTimeout(retryTimer);
    retryTimer = null;
    syncing = true;
    let completed = false;
    try {
      if (bootstrapPromise) await bootstrapPromise;
      if (stopped) return;
      const synced = await reconcileWorkspace(publishRestored, () => stopped, reportActivity);
      completed = true;
      conflictRetryAttempt = 0;
      setStatus(synced ? 'synced' : 'idle');
    } catch (error) {
      if (error instanceof WorkspaceConflictError) {
        setStatus('conflict');
        scheduleConflictRetry();
        return;
      }
      // The regular poll already retries transport failures every five seconds.
      setStatus(syncFailureStatus(error));
    } finally {
      syncing = false;
      if (completed) schedulePendingPush();
    }
  };

  const push = async (keepalive = false) => {
    if (stopped || syncing || options.paused?.() || bootstrapPromise || hasWorkspaceDraftPending()) return;
    const before = currentWorkspaceMeta();
    if (!before.pending) return;
    syncing = true;
    let completed = false;
    reportActivity();
    try {
      const synced = await uploadLocalWorkspace(keepalive, publishRestored);
      completed = true;
      conflictRetryAttempt = 0;
      setStatus(synced ? 'synced' : 'idle');
    } catch (error) {
      const current = readMeta();
      if (current) writeMeta({ ...current, pending: true });
      if (error instanceof WorkspaceConflictError) {
        setStatus('conflict');
        scheduleConflictRetry();
      } else {
        setStatus(syncFailureStatus(error));
      }
    } finally {
      syncing = false;
      if (completed) schedulePendingPush();
    }
  };

  const schedulePendingPush = () => {
    if (!stopped && readMeta()?.pending && !hasWorkspaceDraftPending() && getWorkspaceMutationGeneration() !== acknowledgedMutationGeneration) {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => void push(), SYNC_DEBOUNCE_MS);
    }
  };

  const markDirty = () => {
    if (!options.paused?.() && reportedStatus === 'synced') setStatus('idle');
    const meta = readMeta() || { clientId: clientId(), localUpdatedAt: 0, serverUpdatedAt: 0, pending: false };
    writeMeta({ ...meta, localUpdatedAt: Date.now(), pending: true });
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(() => void push(), SYNC_DEBOUNCE_MS);
  };
  const handleVisibility = () => {
    if (document.visibilityState === 'hidden') void push(true);
    else if (document.visibilityState === 'visible') void reconcile();
  };
  const handlePageHide = () => { void push(true); };
  const periodic = () => {
    void reconcile();
  };

  window.addEventListener(WORKSPACE_CHANGE_EVENT, markDirty);
  window.addEventListener('online', reconcile);
  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('pagehide', handlePageHide);
  const interval = window.setInterval(periodic, SYNC_INTERVAL_MS);
  void reconcile();

  const retry = () => {
    if (stopped || syncing) return;
    setStatus('syncing');
    void reconcile();
  };
  const stop = () => {
    if (syncOwner !== owner) return;
    stopped = true;
    syncOwner = null;
    if (timer) window.clearTimeout(timer);
    if (retryTimer) window.clearTimeout(retryTimer);
    window.clearInterval(interval);
    window.removeEventListener(WORKSPACE_CHANGE_EVENT, markDirty);
    window.removeEventListener('online', reconcile);
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('pagehide', handlePageHide);
  };
  return Object.assign(stop, { retry });
}
