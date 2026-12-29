import type { CanvasDocument, CanvasNode } from './types';
import { normalizeDocument } from './model';
import { CanvasCore } from '../../packages/canvas-core/runtime';
import {
  ensureCanvasStorage,
  loadCanvasDocument,
  readCanvasProjects,
  retainedCanvasProjectId,
  sameCanvasDocument,
  sameCanvasValue,
  saveCanvasActiveProject,
  saveCanvasDocument,
} from './storage';

function layerOrderChanged<T extends { id: string }>(id: string, rows: readonly T[], base: readonly T[]) {
  const currentIds = new Set(rows.map((row) => row.id));
  const sharedIds = new Set(base.filter((row) => currentIds.has(row.id)).map((row) => row.id));
  if (!sharedIds.has(id) || sharedIds.size < 2) return false;

  const hasLayerValues = [...rows, ...base].some((row) => {
    const zIndex = (row as T & { zIndex?: unknown }).zIndex;
    return typeof zIndex === 'number' && Number.isFinite(zIndex);
  });
  if (!hasLayerValues) return false;

  const order = (values: readonly T[]) => values
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => sharedIds.has(row.id))
    .sort((left, right) => {
      const leftLayer = (left.row as T & { zIndex?: unknown }).zIndex;
      const rightLayer = (right.row as T & { zIndex?: unknown }).zIndex;
      const leftValue = typeof leftLayer === 'number' && Number.isFinite(leftLayer) ? leftLayer : left.index;
      const rightValue = typeof rightLayer === 'number' && Number.isFinite(rightLayer) ? rightLayer : right.index;
      return leftValue - rightValue || left.index - right.index;
    })
    .map(({ row }) => row.id);
  const baseOrder = order(base);
  const currentOrder = order(rows);
  const basePositions = new Map(baseOrder.map((rowId, index) => [rowId, index] as const));
  const currentPositions = new Map(currentOrder.map((rowId, index) => [rowId, index] as const));
  const basePosition = basePositions.get(id);
  const currentPosition = currentPositions.get(id);
  if (basePosition === undefined || currentPosition === undefined) return false;
  return baseOrder.some((otherId) => otherId !== id
    && Math.sign(basePosition - basePositions.get(otherId)!) !== Math.sign(currentPosition - currentPositions.get(otherId)!));
}

function sameRow<T extends { id: string }>(left: T, right: T, rows: readonly T[], base: readonly T[]) {
  const comparable = (row: T) => {
    const value = { ...row } as Record<string, unknown>;
    delete value.zIndex;
    return JSON.stringify(value);
  };
  return comparable(left) === comparable(right) && !layerOrderChanged(left.id, rows, base);
}

/** Moving a node must not undo a concurrent file repair. Keep URL, storage key
 * and generation metadata together, including when the repair is the later save. */
function mergeNodeChanges(local: CanvasNode, remote: CanvasNode, base: CanvasNode) {
  if (local.type !== base.type || remote.type !== base.type) return local;
  const moved = local.x !== base.x || local.y !== base.y;
  const resized = local.w !== base.w || local.h !== base.h;
  return {
    ...local,
    x: moved ? local.x : remote.x,
    y: moved ? local.y : remote.y,
    w: resized ? local.w : remote.w,
    h: resized ? local.h : remote.h,
    data: sameCanvasValue(local.data, base.data) ? remote.data : local.data,
  };
}

function mergeCanvasRows<T extends { id: string }>(
  local: readonly T[],
  remote: readonly T[],
  base: readonly T[],
  mergeChanges?: (local: T, remote: T, base: T) => T,
) {
  const localById = new Map(local.map((row) => [row.id, row] as const));
  const remoteById = new Map(remote.map((row) => [row.id, row] as const));
  const baseById = new Map(base.map((row) => [row.id, row] as const));
  const ids = new Set([...remoteById.keys(), ...localById.keys(), ...baseById.keys()]);
  const rows: T[] = [];
  for (const id of ids) {
    const localRow = localById.get(id);
    const remoteRow = remoteById.get(id);
    const baseRow = baseById.get(id);
    if (!baseRow) {
      if (localRow) rows.push(localRow);
      else if (remoteRow) rows.push(remoteRow);
      continue;
    }
    if (!localRow) {
      // A row missing from the local draft but present in its save baseline
      // was intentionally deleted; a remote copy must not resurrect it.
      continue;
    }
    if (!remoteRow) {
      if (!sameRow(localRow, baseRow, local, base)) rows.push(localRow);
      continue;
    }
    rows.push(sameRow(localRow, baseRow, local, base)
      ? remoteRow
      : mergeChanges?.(localRow, remoteRow, baseRow) ?? localRow);
  }
  return rows;
}

/**
 * Keep this editor's current edits while retaining rows written by another
 * tab. The storage adapter still performs the compare-and-swap; this merge is
 * only the bounded retry after that CAS reports a document conflict.
 */
function mergeCanvasDocuments(local: CanvasDocument, remote: CanvasDocument, base: CanvasDocument) {
  return normalizeDocument({
    ...remote,
    ...local,
    nodes: mergeCanvasRows(local.nodes, remote.nodes, base.nodes, mergeNodeChanges),
    edges: mergeCanvasRows(local.edges, remote.edges, base.edges),
    groups: mergeCanvasRows(local.groups, remote.groups, base.groups),
  });
}

type CanvasDocumentSaveOutcome =
  | { saved: true; document: CanvasDocument; rebased: boolean }
  | { saved: false; reason: 'storage'; document: CanvasDocument; rebased: false }
  | { saved: false; reason: 'conflict'; document: CanvasDocument; pendingDocument: CanvasDocument; rebased: false };

type CanvasFlushStatus = 'saved' | 'pending' | 'superseded' | 'storage' | 'conflict';

type CapturedCanvasWrite = {
  document: CanvasDocument;
  baseline: CanvasDocument;
  promise: Promise<boolean>;
};

async function saveCanvasDocumentRecoveringConflict(
  projectId: string,
  document: CanvasDocument,
  expectedDocument: CanvasDocument,
): Promise<CanvasDocumentSaveOutcome> {
  const original = normalizeDocument(document);
  const save = async (): Promise<CanvasDocumentSaveOutcome> => {
    let candidate = original;
    let baseline = normalizeDocument(expectedDocument);
    let rebased = false;
    let storageRetryUsed = false;
    let latestRemote: CanvasDocument | null = null;

    // Keep retries bounded. A conflict rebase always advances the comparison
    // baseline to the newest durable document before another CAS attempt.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      let conflict = false;
      const saved = await saveCanvasDocument(projectId, candidate, baseline, () => { conflict = true; });
      if (saved) {
        return { saved: true, document: candidate, rebased };
      }
      if (!conflict) {
        if (!storageRetryUsed) {
          storageRetryUsed = true;
          const latest = loadCanvasDocument(projectId);
          candidate = mergeCanvasDocuments(candidate, latest, baseline);
          baseline = latest;
          rebased = true;
          continue;
        }
        break;
      }
      if (!readCanvasProjects().some((project) => project.id === projectId)) break;

      const latest = loadCanvasDocument(projectId);
      latestRemote = latest;
      candidate = mergeCanvasDocuments(candidate, latest, baseline);
      baseline = latest;
      rebased = true;
    }

    if (latestRemote) {
      return { saved: false, reason: 'conflict', document: latestRemote, pendingDocument: candidate, rebased: false };
    }
    return { saved: false, reason: 'storage', document: original, rebased: false };
  };

  const lockManager = typeof navigator === 'undefined' ? undefined : navigator.locks;
  return lockManager
    ? lockManager.request(`sanmao.canvas.project.save:${projectId}`, save)
    : save();
}

/** Per-view persistence adapter. CanvasCore remains the document/history owner. */
export class CanvasProjectSession {
  activeId = '';
  private persisted: CanvasDocument | null = null;
  private opening = 0;
  private flushing?: Promise<CanvasFlushStatus>;
  private capturedWrites = new Map<string, CapturedCanvasWrite>();

  /** Bind late media/task callbacks to their originating project, not the displayed tab. */
  capture(view: {
    mounted(): boolean;
    document(): CanvasDocument;
    update(updater: (document: CanvasDocument) => CanvasDocument): void;
    commit(updater: (document: CanvasDocument) => CanvasDocument): void;
    onFailure(): void;
  }, projectId = this.activeId) {
    const isActive = () => view.mounted() && this.activeId === projectId;
    const readDocument = () => isActive() ? view.document() : this.capturedWrites.get(projectId)?.document || loadCanvasDocument(projectId);
    const apply = (updater: (document: CanvasDocument) => CanvasDocument, record: boolean) => {
      if (!projectId || !readCanvasProjects().some((project) => project.id === projectId)) return false;
      if (isActive()) {
        (record ? view.commit : view.update)(updater);
        return true;
      }
      // Keep late results attached to their original canvas and rebase their
      // complete pending draft over concurrent tab edits before persisting.
      const pending = this.capturedWrites.get(projectId);
      const previous = pending?.document || loadCanvasDocument(projectId);
      const baseline = pending?.baseline || previous;
      const core = new CanvasCore(previous);
      const result = core.apply({ id: 'background-result', label: 'canvas.background-result', apply: updater });
      if (!result.changed) return true;
      const priorWrite = pending?.promise || Promise.resolve(true);
      const write: CapturedCanvasWrite = { document: result.document, baseline, promise: Promise.resolve(false) };
      write.promise = priorWrite.then(async () => {
        const outcome = await saveCanvasDocumentRecoveringConflict(projectId, write.document, write.baseline);
        if (outcome.saved) write.document = outcome.document;
        if (this.capturedWrites.get(projectId) === write) {
          if (outcome.saved || !readCanvasProjects().some((project) => project.id === projectId)) {
            this.capturedWrites.delete(projectId);
          } else {
            view.onFailure();
          }
        }
        return outcome.saved;
      });
      this.capturedWrites.set(projectId, write);
      return true;
    };
    return { projectId, isActive, readDocument,
      updateDoc: (updater: (document: CanvasDocument) => CanvasDocument) => apply(updater, false),
      commit: (updater: (document: CanvasDocument) => CanvasDocument) => apply(updater, true),
    };
  }

  hasUnsavedChanges(document: CanvasDocument) {
    return Boolean(this.activeId && this.persisted && !sameCanvasDocument(document, this.persisted));
  }

  /** Wait for a captured background write before reporting a durable result. */
  waitForPersistence(projectId = this.activeId) {
    return this.capturedWrites.get(projectId)?.promise || Promise.resolve(true);
  }

  open(id: string) {
    this.opening += 1;
    this.flushing = undefined;
    this.activeId = id;
    this.persisted = loadCanvasDocument(id);
    void Promise.resolve(saveCanvasActiveProject(id)).catch(() => {});
    return this.capturedWrites.get(id)?.document || this.persisted;
  }

  async save(document: CanvasDocument) {
    if (!this.activeId || !this.persisted) return true;
    const opening = this.opening;
    if (!await saveCanvasDocument(this.activeId, document, this.persisted)) return false;
    if (opening !== this.opening) return false;
    this.persisted = normalizeDocument(document);
    return true;
  }

  /**
   * Recover interactive autosaves and background results from same-project
   * storage conflicts. The ordinary save method stays strict for callers that
   * must not overwrite a newer tab. Rebasing returns the merged document so the
   * active CanvasCore projection can retain remote rows as well.
   */
  async saveRecoveringConflict(document: CanvasDocument): Promise<CanvasDocumentSaveOutcome> {
    const normalized = normalizeDocument(document);
    if (!this.activeId || !this.persisted) return { saved: false, reason: 'storage' as const, document: normalized, rebased: false as const };

    const opening = this.opening;
    const outcome = await saveCanvasDocumentRecoveringConflict(this.activeId, normalized, this.persisted);
    if (opening !== this.opening) return outcome;
    if (!outcome.saved) {
      if (outcome.reason === 'conflict') this.persisted = outcome.document;
      return outcome;
    }

    this.persisted = outcome.document;
    const captured = this.capturedWrites.get(this.activeId);
    if (captured && sameCanvasDocument(captured.document, normalized)) {
      this.capturedWrites.delete(this.activeId);
    }
    return outcome;
  }

  /** Autosave, page hide and navigation must flush the same live draft. */
  flush(core: Pick<CanvasCore<CanvasDocument>, 'document' | 'sync'>) {
    if (this.flushing) return this.flushing;
    const opening = this.opening;
    this.flushing = this.flushDraft(core, opening).finally(() => {
      if (opening === this.opening) this.flushing = undefined;
    });
    return this.flushing;
  }

  private async flushDraft(core: Pick<CanvasCore<CanvasDocument>, 'document' | 'sync'>, opening: number): Promise<CanvasFlushStatus> {
    // Continuous edits can keep arriving. Leave the last draft dirty for the
    // next autosave instead of acknowledging it or allowing navigation.
    for (let pass = 0; pass < 3; pass += 1) {
      const submitted = core.document();
      const result = await this.saveRecoveringConflict(submitted);
      if (opening !== this.opening) return 'superseded';
      if (!result.saved && result.reason === 'storage') return 'storage';

      const current = core.document();
      if (!result.saved || result.rebased) {
        // Preserve edits and completed media received while this write awaited
        // IndexedDB. Only the submitted snapshot is a valid merge baseline.
        const merged = result.saved ? result.document : result.pendingDocument;
        core.sync(current === submitted ? merged : mergeCanvasDocuments(
          normalizeDocument(current), merged, normalizeDocument(submitted),
        ));
      }
      if (!result.saved) return 'conflict';
      if (!this.hasUnsavedChanges(core.document())) return 'saved';
    }
    return 'pending';
  }

  async refresh(document: CanvasDocument) {
    const storage = await ensureCanvasStorage();
    const activeId = retainedCanvasProjectId(storage.projects, this.activeId, storage.activeId)!;
    // A refresh must not replace an editing document, nor reset its undo history.
    if (this.hasUnsavedChanges(document)) return { projects: storage.projects, activeId: this.activeId, migrated: storage.migrated };
    const stored = loadCanvasDocument(activeId);
    const changed = activeId !== this.activeId || !this.persisted || !sameCanvasDocument(stored, this.persisted);
    if (changed) {
      this.opening += 1;
      this.flushing = undefined;
    }
    this.activeId = activeId;
    this.persisted = stored;
    return { projects: storage.projects, activeId, migrated: storage.migrated, ...(changed ? { document: stored } : {}) };
  }
}
