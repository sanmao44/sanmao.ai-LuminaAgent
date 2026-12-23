import { canvasGenerationLogRecoveryStatus, canvasNodeHasCurrentTask, recoverCanvasTask } from './task-recovery';
import type { CanvasDocument, CanvasNodeParams } from './types';
import { canvasVariantVideoTaskData, canvasVideoTaskProgress } from './variant-batch';

export type CanvasTaskRecordSnapshot = {
  status?: string;
  errorCode?: string;
  error?: string;
  imageUrls?: readonly unknown[];
  imageLayerSets?: readonly (CanvasDocument['nodes'][number]['data']['layerSet'] | null | undefined)[];
};

export type CanvasTaskRecordRecoveryResult =
  | { kind: 'recovered'; imageCount: number }
  | { kind: 'pending' }
  | { kind: 'unconfirmed' }
  | { kind: 'missing_output' }
  | { kind: 'terminal' }
  | { kind: 'save_failed'; taskState: 'recovered' | 'pending' | 'unconfirmed' }
  | { kind: 'stale' };

export type CanvasTaskRecordInspection =
  | { kind: 'success'; imageCount: number }
  | { kind: 'pending' }
  | { kind: 'unconfirmed' }
  | { kind: 'missing_output' }
  | { kind: 'terminal' };

export function inspectCanvasTaskRecord(record: CanvasTaskRecordSnapshot): CanvasTaskRecordInspection {
  const urls = [...new Set((record.imageUrls || [])
    .map((url) => String(url || '').trim())
    .filter(Boolean))];
  const status = urls.length ? 'success' : canvasGenerationLogRecoveryStatus(record);
  if (record.status === 'success' && !urls.length) return { kind: 'missing_output' };
  if (status === 'unconfirmed') return { kind: 'unconfirmed' };
  if (status !== 'success' && status !== 'pending') return { kind: 'terminal' };
  if (status === 'pending') return { kind: 'pending' };
  return { kind: 'success', imageCount: urls.length };
}

export async function applyCanvasTaskRecordRecovery(input: {
  record: CanvasTaskRecordSnapshot;
  nodeId: string;
  taskId: string;
  imageParams: CanvasNodeParams;
  updateDocument(updater: (document: CanvasDocument) => CanvasDocument): boolean | void | Promise<boolean | void>;
  waitForPersistence?: () => Promise<boolean>;
  queueCheckpoint(): void;
}): Promise<CanvasTaskRecordRecoveryResult> {
  const urls = [...new Set((input.record.imageUrls || [])
    .map((url) => String(url || '').trim())
    .filter(Boolean))];
  const inspection = inspectCanvasTaskRecord(input.record);
  if (inspection.kind === 'missing_output' || inspection.kind === 'terminal') return inspection;
  const status = inspection.kind === 'success' ? 'success' : inspection.kind;

  let changed = false;
  let matched = false;
  const saved = await input.updateDocument((document) => {
    const node = document.nodes.find((item) => item.id === input.nodeId);
    if (!canvasNodeHasCurrentTask(node, input.taskId)) return document;
    matched = true;
    const next = recoverCanvasTask(document, {
      nodeId: input.nodeId,
      taskId: input.taskId,
      status,
      urls,
      imageLayerSets: input.record.imageLayerSets ? [...input.record.imageLayerSets] : undefined,
      error: input.record.error,
      imageParams: input.imageParams,
    });
    changed = next !== document;
    return next;
  });
  const persisted = input.waitForPersistence ? await input.waitForPersistence() : true;
  const taskState = status === 'success' ? 'recovered' : status === 'unconfirmed' ? 'unconfirmed' : 'pending';
  if (!persisted) return { kind: 'save_failed', taskState };
  if (saved === false) return { kind: 'save_failed', taskState };
  if (!matched) return { kind: 'stale' };
  if (!changed) {
    if (status === 'success') return { kind: 'recovered', imageCount: urls.length };
    return status === 'unconfirmed' ? { kind: 'unconfirmed' } : { kind: 'pending' };
  }

  if (status === 'success') {
    input.queueCheckpoint();
    return { kind: 'recovered', imageCount: inspection.kind === 'success' ? inspection.imageCount : urls.length };
  }
  return status === 'unconfirmed' ? { kind: 'unconfirmed' } : { kind: 'pending' };
}

/** Read the existing Worker task and project its result; recovery never submits a generation. */
export async function applyCanvasVideoTaskRecovery(input: {
  nodeId: string;
  taskId: string;
  imageParams: CanvasNodeParams;
  readTask(taskId: string): Promise<Parameters<typeof canvasVideoTaskProgress>[0]>;
  updateDocument(updater: (document: CanvasDocument) => CanvasDocument): boolean | void | Promise<boolean | void>;
}) {
  const task = await input.readTask(input.taskId).catch(() => null);
  if (!task) return { kind: 'unavailable' as const };
  const progress = canvasVideoTaskProgress(task);
  if (progress.status === 'failed') return { kind: 'terminal' as const };
  if (progress.status === 'completed' && !progress.url) return { kind: 'missing_output' as const };

  let changed = false;
  const saved = await input.updateDocument((document) => {
    const node = document.nodes.find((item) => item.id === input.nodeId);
    if (node?.type !== 'media' || node.data.kind !== 'video' || node.data.url
      || !canvasNodeHasCurrentTask(node, input.taskId)) return document;
    if (!progress.url) {
      if (node.data.taskTracking === 'stopped') return document;
      const data = canvasVariantVideoTaskData({ ...node.data, taskTracking: undefined }, task, Date.now());
      changed = true;
      return { ...document, nodes: document.nodes.map((item) => item === node ? { ...item, data } : item) };
    }
    const next = recoverCanvasTask(document, {
      nodeId: input.nodeId,
      taskId: input.taskId,
      status: 'success',
      urls: [progress.url],
      imageParams: input.imageParams,
    });
    changed = next !== document;
    return next;
  });
  if (saved === false) return { kind: 'save_failed' as const };
  if (!changed) return { kind: 'stale' as const };
  return { kind: progress.url ? 'recovered' as const : 'pending' as const };
}
