import { addEdge, createMedia, nodeById, nodeSize } from './model';
import type { CanvasDocument, CanvasNode, CanvasNodeData, CanvasNodeParams, CanvasTaskTracking } from './types';
import type { GenerationLog } from '@/lib/generation-log';
import { CANVAS_TASK_STALE_AFTER_MS } from './activity-log';
import { canvasVariantBatchStatus } from './variant-status';
import { canBatchRetryUpscaleTask, type UpscaleRetryDisposition } from '../upscale-task-retry-policy';

export function canvasNodeTaskIds(node: CanvasNode | undefined) {
  if (!node) return [];
  return [...new Set([
    node.data.jobId,
    node.data.generation?.taskId,
    node.data.upscaleRequestId,
    node.data.recoveryTaskId,
    node.data.musicTask?.id,
    ...(node.data.musicTasks || []).map((task) => task.id),
    node.data.threeDTask?.id,
    ...(node.data.variantStates || []).flatMap((state) => state.taskIds || []),
  ].map((value) => String(value || '').trim()).filter(Boolean))];
}

function latestVariantTaskId(state: NonNullable<CanvasNode["data"]["variantStates"]>[number]) {
  return (state.taskIds || []).map((value) => String(value || "").trim()).filter(Boolean).at(-1) || "";
}

function canvasVideoNodeTaskId(node: CanvasNode) {
  return String(node.data.jobId || node.data.generation?.taskId || '').trim();
}

export function canvasNodeActiveTaskIds(node: CanvasNode | undefined) {
  if (!node || node.data.taskTracking === 'stale' || node.data.taskTracking === 'stopped') return [];
  const activeUpscaleWithPreviousImage = node.type === 'upscale'
    && (node.data.status === 'queued' || node.data.status === 'running')
    && Boolean(node.data.upscaleRequestId);
  if (node.data.url && !activeUpscaleWithPreviousImage) return [];
  const activeStatus = (status: unknown) => status === 'queued' || status === 'running' || status === 'pending';
  const isActiveId = (value: unknown) => String(value || '').trim();
  if (node.type === 'generator' && node.data.variantStates?.length) {
    return [...new Set(node.data.variantStates
      .filter((state) => activeStatus(state.status))
      .map(latestVariantTaskId)
      .map(isActiveId)
      .filter(Boolean))];
  }
  if (node.data.status !== 'queued' && node.data.status !== 'running') return [];
  if (node.type === 'media' && node.data.kind === 'video') {
    const taskId = canvasVideoNodeTaskId(node);
    return taskId ? [taskId] : [];
  }
  return [...new Set([
    node.data.jobId,
    node.data.generation?.taskId,
    node.data.upscaleRequestId,
    ...(node.data.musicTask && activeStatus(node.data.musicTask.status) ? [node.data.musicTask.id] : []),
    ...(node.data.musicTasks || []).filter((task) => activeStatus(task.status)).map((task) => task.id),
    ...(node.data.threeDTask && activeStatus(node.data.threeDTask.status) ? [node.data.threeDTask.id] : []),
  ].map(isActiveId).filter(Boolean))];
}

/** A Worker snapshot can confirm work after the canvas stopped receiving updates. */
export function canvasActiveTaskIds(nodes: readonly CanvasNode[], logs: readonly GenerationLog[]) {
  const activeIds = new Set(nodes.flatMap(canvasNodeActiveTaskIds));
  const waitingVideos = new Set(logs.filter((log) => log.status === 'pending' && log.videoWait)
    .map((log) => String(log.taskId || log.id).trim()));
  for (const node of nodes) {
    if (node.type !== 'media' || node.data.kind !== 'video' || node.data.url || node.data.taskTracking === 'stopped') continue;
    const taskId = canvasVideoNodeTaskId(node);
    if (waitingVideos.has(taskId)) activeIds.add(taskId);
  }
  return activeIds;
}

export function canvasNodeHasTask(node: CanvasNode | undefined, taskId: string) {
  const normalizedTaskId = String(taskId || '').trim();
  return Boolean(normalizedTaskId && canvasNodeTaskIds(node).includes(normalizedTaskId));
}

/** Match both ordinary node task ids and ids retained on a variant generator. */
export function canvasNodeTracksTask(node: CanvasNode | undefined, taskId: string) {
  const normalizedTaskId = String(taskId || '').trim();
  if (!node || !normalizedTaskId) return false;
  return canvasNodeHasTask(node, normalizedTaskId)
    || Boolean(node.data.variantStates?.some((state) =>
      state.taskIds?.some((id) => String(id || '').trim() === normalizedTaskId),
    ));
}

/** Match only the live attempt; prior IDs remain available for logs and recovery history. */
export function canvasNodeHasCurrentTask(node: CanvasNode | undefined, taskId: string) {
  const normalizedTaskId = String(taskId || '').trim();
  if (!node || !normalizedTaskId) return false;
  if (node.type === 'generator') {
    const variantHistory = node.data.variantStates?.filter((state) =>
      state.taskIds?.some((id) => String(id || '').trim() === normalizedTaskId),
    ) || [];
    if (variantHistory.length) {
      return variantHistory.some((state) => String(state.taskIds?.at(-1) || '').trim() === normalizedTaskId);
    }
  }
  if (node.type === 'media' && node.data.kind === 'video') return canvasVideoNodeTaskId(node) === normalizedTaskId;
  return canvasNodeHasTask(node, normalizedTaskId);
}

/** Whether a node still represents work being observed by the current canvas. */
export function canvasNodeIsActivelyTrackingTask(node: CanvasNode | undefined) {
  return canvasNodeActiveTaskIds(node).length > 0;
}

export function canvasNodeCanStopTask(node: CanvasNode | undefined, taskId: string) {
  if (!canvasNodeHasCurrentTask(node, taskId) || !node) return false;
  if (node.type === 'generator') {
    const normalizedTaskId = String(taskId || '').trim();
    const state = node.data.variantStates?.find((item) =>
      String(item.taskIds?.at(-1) || '').trim() === normalizedTaskId,
    );
    if (state) return state.status === 'running' || state.taskTracking === 'stale';
  }
  return canvasNodeIsActivelyTrackingTask(node);
}

export type CanvasBackgroundTaskTarget = { nodeId: string; taskId: string };

/** Enumerate persisted task identities that can safely be reconciled after refresh. */
export function canvasBackgroundTaskTargets(nodes: readonly CanvasNode[]): CanvasBackgroundTaskTarget[] {
  const targets: CanvasBackgroundTaskTarget[] = [];
  for (const node of nodes) {
    if (node.type === 'generator') {
      if (node.data.kind === 'video') continue;
      for (const state of node.data.variantStates || []) {
        const taskId = String(state.taskIds?.at(-1) || '').trim();
        const recoverable = state.status === 'running'
          || (state.status === 'failed' && (state.taskTracking === 'stale' || state.taskTracking === 'stopped'));
        if (taskId && recoverable) targets.push({ nodeId: node.id, taskId });
      }
      continue;
    }
    if (!canRecoverCanvasTaskInBackground(node)) continue;
    const taskId = String(node.type === 'upscale'
      ? node.data.jobId || node.data.upscaleRequestId || ''
      : node.data.jobId || node.data.generation?.taskId || '').trim();
    if (taskId) targets.push({ nodeId: node.id, taskId });
  }
  return targets;
}

/** An active upscale without its request key cannot be queried safely. */
export function canvasUpscaleTaskIdentityMissing(node: CanvasNode | undefined) {
  if (node?.type !== 'upscale' || String(node.data.upscaleRequestId || '').trim()) return false;
  return node.data.status === 'queued' || node.data.status === 'running'
    || node.data.taskTracking === 'stale' || node.data.taskTracking === 'stopped';
}

/** A retained upscale task identity must be reconciled before another paid request can start. */
export function canvasUpscaleTaskRequiresRecovery(node: CanvasNode | undefined) {
  if (node?.type !== 'upscale' || !String(node.data.upscaleRequestId || '').trim()) return false;
  return node.data.status === 'queued' || node.data.status === 'running'
    || node.data.taskTracking === 'stale' || node.data.taskTracking === 'stopped';
}

/** Active videos have their own poller; failed or paused nodes still need late-result checks. */
export function canRecoverCanvasTaskInBackground(node: CanvasNode) {
  if (node.type === 'upscale') {
    // A retry may retain its previous image URL; queued and running requests still need reconciliation.
    return canvasUpscaleTaskRequiresRecovery(node);
  }
  if (node.type === 'angle') return Boolean(node.data.jobId)
    && (node.data.taskTracking === 'stale' || node.data.taskTracking === 'stopped');
  if (node.type !== 'prompt' && node.type !== 'media') return false;
  const taskId = String(node.data.jobId || node.data.generation?.taskId || '').trim();
  if (!taskId || node.data.url) return false;
  if (node.type === 'media' && node.data.kind === 'video') {
    return node.data.status === 'failed' || node.data.taskTracking === 'stale' || node.data.taskTracking === 'stopped';
  }
  return node.data.status === 'queued' || node.data.status === 'running'
    || node.data.taskTracking === 'stale' || node.data.taskTracking === 'stopped';
}

/** A missing task snapshot is not a provider failure; keep tracking the same video task. */
export function retainCanvasVideoTaskAfterMissingSnapshot(document: CanvasDocument, input: {
  nodeId: string;
  taskId: string;
}) {
  const node = nodeById(document, input.nodeId);
  if (!canvasNodeHasCurrentTask(node, input.taskId)
    || node?.type !== 'media'
    || node.data.kind !== 'video'
    || node.data.url
    || !['queued', 'running'].includes(String(node.data.status || ''))
    || node.data.taskTracking) return document;

  const statusLabel = '任务状态暂不可用，正在重新查询';
  if (node.data.statusLabel === statusLabel) return document;
  return {
    ...document,
    nodes: document.nodes.map((item) => item.id === node.id
      ? { ...item, data: { ...item.data, statusLabel } }
      : item),
  };
}

export function canvasVideoTaskSnapshotRetryDelayMs(attempt: number) {
  const retryIndex = Math.max(0, Math.floor(Number(attempt) || 1) - 1);
  return Math.min(30_000, 5_000 * 2 ** Math.min(3, retryIndex));
}

export function canvasVideoTaskSnapshotExpired(since: number, now = Date.now()) {
  return Number.isFinite(since) && since > 0 && now - since >= CANVAS_TASK_STALE_AFTER_MS;
}

/** Keep unconfirmed provider receipts distinct from confirmed running tasks. */
export function canvasGenerationLogRecoveryStatus(log: { status?: string; errorCode?: string }) {
  return log.status === 'error' && log.errorCode === 'provider_result_unconfirmed'
    ? 'unconfirmed'
    : log.status;
}

export function canvasNodeForGenerationLog(document: CanvasDocument, log: Pick<GenerationLog, 'id' | 'taskId' | 'nodeId' | 'prompt' | 'mode' | 'mediaKind'>) {
  const taskId = String(log.taskId || log.id || '');
  const taskNode = document.nodes.find((node) => canvasNodeTracksTask(node, taskId));
  if (taskNode) return taskNode;
  const recoveryNode = document.nodes.find((node) =>
    node.type === 'media' && node.data.kind === 'audio' && node.data.recoveryTaskId === taskId,
  );
  if (recoveryNode) return recoveryNode;

  const variantNode = document.nodes.find((node) =>
    node.type === 'generator' && node.data.variantStates?.some((state) =>
      state.taskIds?.some((id) => String(id) === taskId),
    ),
  );
  if (variantNode) return variantNode;

  const expectedKind = log.mediaKind || (log.mode === 'video' ? 'video' : log.mode === 'audio' ? 'audio' : 'image');
  const linkedNode = log.nodeId ? nodeById(document, log.nodeId) : undefined;
  if (linkedNode && (linkedNode.data.kind || 'image') === expectedKind) return linkedNode;

  return document.nodes.find((node) =>
    node.data.generation?.prompt === log.prompt && (node.data.kind || 'image') === expectedKind,
  );
}

/** Merge HTTP and recovery results by task/url while keeping existing node identities. */
export function mergeCanvasTaskImages(document: CanvasDocument, nodeId: string, taskId: string, outputs: CanvasNode[]) {
  const target = nodeById(document, nodeId);
  if (!canvasNodeHasTask(target, taskId) || !outputs.length) return document;
  const fillsTarget = target!.type === 'media';
  const uniqueOutputs = [...new Map(outputs.filter((output) => output.data.url)
    .map((output) => [output.data.url!, output])).values()];
  if (!uniqueOutputs.length) return document;
  // A partial or reordered response must not replace an already recovered image.
  const targetOutput = fillsTarget && target!.data.url && target!.data.generation?.taskId === taskId
    ? uniqueOutputs.find((output) => output.data.url === target!.data.url)
    : fillsTarget ? uniqueOutputs[0] : undefined;
  const existing = new Map(document.nodes.filter((node) => node.data.generation?.taskId === taskId && node.data.url)
    .map((node) => [node.data.url!, node]));
  if (targetOutput) existing.set(targetOutput.data.url!, target!);
  const additions: CanvasNode[] = [];
  for (const output of uniqueOutputs) {
    const url = output.data.url;
    if (!url || existing.has(url)) continue;
    existing.set(url, output);
    additions.push(output);
  }
  let next: CanvasDocument = {
    ...document,
    nodes: document.nodes.map((node) => {
      const output = fillsTarget && node.id === nodeId ? targetOutput
        : uniqueOutputs.find((candidate) => candidate.data.url === node.data.url && node.data.generation?.taskId === taskId);
      return output ? { ...node, data: { ...node.data, ...output.data, status: 'completed' as const, statusLabel: '图片已完成', taskTracking: undefined, taskUpdatedAt: undefined, progress: 100, processingStartedAt: undefined } } : node;
    }).concat(additions),
  };
  additions.forEach((node) => { next = addEdge(next, nodeId, node.id, 'right', 'left', fillsTarget ? 'variant' : 'generated'); });
  return next;
}

type UpscaleRecoveryReceipt = {
  status?: string;
  errorCode?: string;
  providerTaskId?: string;
  retryDisposition?: UpscaleRetryDisposition;
};

type UpscaleRecoveryStatus = 'queued' | 'processing' | 'succeeded' | 'failed' | 'unconfirmed';
const CANVAS_UPSCALE_LOCAL_WAIT_MS = 4 * 60_000;

/** Provider results win over local timeouts, cancellation, and other observation failures. */
export function canvasUpscaleRecoveryStatus(
  snapshot: UpscaleRecoveryReceipt | null | undefined,
  log: UpscaleRecoveryReceipt | null | undefined,
  hasImageUrl: boolean,
): UpscaleRecoveryStatus {
  if (hasImageUrl || snapshot?.status === 'succeeded' || log?.status === 'success') return 'succeeded';
  if (snapshot?.status === 'queued' || snapshot?.status === 'processing') return snapshot.status;
  if (snapshot?.status === 'failed' && canBatchRetryUpscaleTask({ ...snapshot, status: 'failed' })) return 'failed';
  if (!snapshot && log?.status === 'error'
    && (log.errorCode === 'upscale_provider_failed' || canBatchRetryUpscaleTask({ ...log, status: 'failed' }))) return 'failed';
  if (snapshot?.status === 'failed' || snapshot?.status === 'cancelled' || log?.status === 'error') return 'unconfirmed';
  return 'processing';
}

/** Resolve an upscale result from its Worker snapshot, falling back to the persisted generation log. */
export function canvasUpscaleTaskImageUrl(
  snapshot: { images?: readonly { url?: unknown }[]; task?: { localImageUrl?: unknown; remoteImageUrl?: unknown } } | null | undefined,
  log?: { imageUrls?: readonly unknown[] } | null,
) {
  return [...(snapshot?.images || []).map((image) => image?.url), snapshot?.task?.localImageUrl, snapshot?.task?.remoteImageUrl, ...(log?.imageUrls || [])]
    .map((url) => String(url || '').trim())
    .find(Boolean) || '';
}

/** Project a read-only Worker snapshot onto its existing upscale node. */
export function recoverCanvasUpscaleTask(document: CanvasDocument, input: {
  nodeId: string;
  taskId: string;
  requestId: string;
  status: UpscaleRecoveryStatus;
  imageUrl?: string;
  modelName?: string;
  error?: string;
  now?: number;
}): CanvasDocument {
  const current = nodeById(document, input.nodeId);
  if (current?.type !== 'upscale'
    || (String(current.data.jobId || '') !== input.taskId && String(current.data.upscaleRequestId || '') !== input.taskId)
    || String(current.data.upscaleRequestId || '') !== input.requestId
    || (current.data.status === 'completed' && current.data.url)) return document;

  const imageUrl = String(input.imageUrl || '').trim();
  if (imageUrl) {
    if (current.data.url === imageUrl && current.data.status === 'completed') return document;
    return {
      ...document,
      nodes: document.nodes.map((node) => node.id === current.id ? {
        ...node,
        data: {
          ...node.data,
          kind: 'image' as const,
          url: imageUrl,
          ...(node.data.mask && node.data.url !== imageUrl ? { mask: undefined } : {}),
          role: '超分结果',
          resultSource: 'upscale-node' as const,
          ...(input.modelName ? { model: input.modelName } : {}),
          status: 'completed' as const,
          statusLabel: '超分节点生成的结果',
          taskTracking: undefined,
          taskUpdatedAt: undefined,
          progress: 100,
          processingStartedAt: undefined,
          generation: node.data.generation ? {
            ...node.data.generation,
            taskId: input.requestId,
            updatedAt: Date.now(),
          } : node.data.generation,
        },
      } : node),
    };
  }

  if (input.status === 'queued' || input.status === 'processing') {
    const startedAt = current.data.processingStartedAt;
    if (!startedAt || (input.now ?? Date.now()) - startedAt < CANVAS_UPSCALE_LOCAL_WAIT_MS) return document;
  }
  const tracking: CanvasTaskTracking | undefined = input.status === 'failed'
    ? undefined
    : current.data.taskTracking === 'stopped' ? 'stopped' : 'stale';
  const statusLabel = input.status === 'failed'
    ? input.error || '超分处理失败'
    : input.status === 'succeeded'
      ? '超分已完成，图片地址暂不可用；请勿重复提交'
      : '超分结果待确认，已停止本机等待；请检查结果，勿重复提交';
  if (current.data.status === 'failed' && current.data.statusLabel === statusLabel && current.data.taskTracking === tracking) return document;
  return {
    ...document,
    nodes: document.nodes.map((node) => node.id === current.id ? {
      ...node,
      data: {
        ...node.data,
        status: 'failed' as const,
        statusLabel,
        taskTracking: tracking,
        taskUpdatedAt: undefined,
        progress: undefined,
        processingStartedAt: undefined,
      },
    } : node),
  };
}

/** A document operation; callers apply it through CanvasCore, without owning task lifecycle. */
export function recoverCanvasTask(document: CanvasDocument, input: {
  nodeId: string;
  taskId: string;
  status: string | undefined;
  urls: string[];
  imageLayerSets?: Array<CanvasNodeData['layerSet'] | null>;
  error?: string;
  imageParams: CanvasNodeParams;
}) {
  const current = nodeById(document, input.nodeId);
  if (!canvasNodeHasCurrentTask(current, input.taskId)) return document;
  if (current?.type === 'generator') {
    const normalizedTaskId = String(input.taskId || '').trim();
    const variantIndex = current.data.variantStates?.findIndex(
      (state) => String(state.taskIds?.at(-1) || '').trim() === normalizedTaskId,
    ) ?? -1;
    if (variantIndex < 0) return document;
    const state = current.data.variantStates![variantIndex];
    const updateVariant = (patch: Partial<typeof state>) => {
      const variantStates = current.data.variantStates!.map((item, index) =>
        index === variantIndex ? { ...item, ...patch, updatedAt: Date.now() } : item,
      );
      const status = canvasVariantBatchStatus(variantStates);
      const kind = current.data.kind === 'video' ? '视频' : '图片';
      return {
        ...document,
        nodes: document.nodes.map((node) => node.id === current.id
          ? { ...node, data: { ...node.data, variantStates, status,
            statusLabel: status === 'completed' ? `${kind}变体生成完成`
              : status === 'failed' ? `部分${kind}变体失败` : `${kind}变体生成中`,
            ...(status === 'completed' || status === 'failed' ? { processingStartedAt: undefined } : {}) } }
          : node),
      };
    };
    if (input.status === 'stalled' || input.status === 'unconfirmed') {
      const statusLabel = input.error || '变体结果待核对';
      if (state.status === 'completed' || state.taskTracking === 'stopped' || state.taskTracking === 'stale') {
        return markCanvasTaskMaskUnconfirmed(document, normalizedTaskId, statusLabel);
      }
      return markCanvasTaskMaskUnconfirmed(
        updateVariant({ status: 'failed', taskTracking: 'stale', progress: undefined, error: statusLabel }),
        normalizedTaskId,
        statusLabel,
      );
    }
    if (input.status === 'pending') return document;
    if (input.status === 'error') {
      if (state.status === 'completed' || state.taskTracking === 'stopped' || state.taskTracking === 'stale') return document;
      return updateVariant({ status: 'failed', progress: undefined, error: input.error || '变体生成失败' });
    }
    if (input.status !== 'success') return document;
    const urls = [...new Set(input.urls.filter(Boolean))];
    if (!urls.length || current.data.kind !== 'image') return document;
    const existingByUrl = new Map(document.nodes
      .filter((node) => node.data.generation?.taskId === normalizedTaskId && node.data.url)
      .map((node) => [String(node.data.url), node]));
    const baseX = current.x + nodeSize(current).w + 110;
    const outputs = urls.map((url, index) => {
      const existingOutput = existingByUrl.get(url);
      const layerSet = input.imageLayerSets?.[index];
      if (existingOutput) {
        return layerSet && !existingOutput.data.layerSet
          ? { ...existingOutput, data: { ...existingOutput.data, layerSet } }
          : existingOutput;
      }
      return createMedia(
        'image', url, `图片变体 ${variantIndex + 1}-${index + 1}`,
        { x: baseX + (index % 2) * 400, y: current.y + Math.floor(index / 2) * 300 },
        { role: '变体结果', ...(layerSet ? { layerSet } : {}), generation: {
          kind: 'image', prompt: String(current.data.generation?.prompt || state.instruction),
          params: current.data.params || input.imageParams, referenceIds: [], sourceGeneratorId: current.id,
          variantBatchId: String(current.data.variantBatchId || ''), variantIndex,
          variantInstruction: state.instruction, taskId: normalizedTaskId, createdAt: state.updatedAt || Date.now(),
        } },
      );
    });
    const outputsById = new Map(outputs.map((output) => [output.id, output]));
    const nextNodes = document.nodes.map((node) => outputsById.get(node.id) || node);
    const nextEdges = [...document.edges];
    for (const output of outputs) {
      if (!nextNodes.some((node) => node.id === output.id)) nextNodes.push(output);
      if (!nextEdges.some((edge) => edge.source === current.id && edge.target === output.id)) {
        nextEdges.push({ id: `edge-${normalizedTaskId}-${output.id}`, source: current.id, target: output.id,
          sourcePort: 'right', targetPort: 'left', kind: 'generated' });
      }
    }
    const resultIds = outputs.map((output) => output.id);
    const variantStates = current.data.variantStates!.map((item, index) => index === variantIndex
      ? { ...item, status: 'completed' as const, taskTracking: undefined, progress: 100, error: undefined,
        resultIds: [...new Set([...(item.resultIds || []), ...resultIds])], updatedAt: Date.now() }
      : item);
    const status = canvasVariantBatchStatus(variantStates);
    return {
      ...document,
      nodes: nextNodes.map((node) => node.id === current.id ? { ...node, data: { ...node.data, variantStates, status,
        statusLabel: status === 'completed' ? '图片变体生成完成'
          : status === 'failed' ? '部分图片变体失败' : '图片变体生成中',
        ...(status === 'completed' || status === 'failed' ? { processingStartedAt: undefined } : {}) } } : node),
      edges: nextEdges,
    };
  }
  if (!canvasNodeHasTask(current, input.taskId)) return document;
  const node = current!;
  if (input.status === 'stalled') {
    const statusLabel = input.error || '长时间未收到回执，结果状态待确认';
    if (node.data.url || node.data.status === 'completed' || node.data.taskTracking === 'stopped' || node.data.taskTracking === 'stale') {
      return markCanvasTaskMaskUnconfirmed(document, input.taskId, statusLabel);
    }
    return markCanvasTaskMaskUnconfirmed({ ...document, nodes: document.nodes.map((item) => item.id === node.id
      ? { ...item, data: { ...item.data, status: 'failed' as const, statusLabel, taskTracking: 'stale' as const, taskUpdatedAt: undefined, progress: undefined, processingStartedAt: undefined } } : item) }, input.taskId, statusLabel);
  }
  if (input.status === 'unconfirmed') {
    const statusLabel = '结果待确认';
    if (node.data.url || node.data.status === 'completed' || node.data.taskTracking === 'stopped'
      || node.data.taskTracking === 'stale') return markCanvasTaskMaskUnconfirmed(document, input.taskId, statusLabel);
    return markCanvasTaskMaskUnconfirmed({ ...document, nodes: document.nodes.map((item) => item.id === node.id
      ? { ...item, data: { ...item.data, status: 'failed' as const, statusLabel, taskTracking: 'stale' as const, taskUpdatedAt: undefined, progress: undefined, processingStartedAt: undefined } } : item) }, input.taskId, statusLabel);
  }
  if (input.status !== 'success') {
    if (node.data.url || node.data.status === 'completed' || !input.status || !['pending', 'error'].includes(input.status)) return document;
    if (input.status === 'pending' && node.data.taskTracking) return document;
    return { ...document, nodes: document.nodes.map((item) => item.id === node.id
      ? { ...item, data: { ...item.data, status: input.status === 'error' ? 'failed' as const : 'running' as const,
        ...(input.status === 'error' ? { progress: undefined, processingStartedAt: undefined, taskTracking: undefined, taskUpdatedAt: undefined } : {}),
        statusLabel: input.status === 'error' ? input.error || '生成失败' : '服务商仍在生成，请稍候' } } : item) };
  }
  const urls = [...new Set(input.urls.filter(Boolean))];
  if (node.data.kind === 'video') {
    if (!urls[0]) return document;
    const generation = node.data.generation;
    return { ...document, nodes: document.nodes.map((item) => {
      if (item.id === node.id) return {
        ...item,
        data: { ...item.data, url: urls[0], status: 'completed' as const, statusLabel: '视频已完成', taskTracking: undefined, taskUpdatedAt: undefined, progress: 100, processingStartedAt: undefined },
      };
      const index = generation?.variantIndex;
      if (item.id !== generation?.sourceGeneratorId || item.type !== 'generator' || typeof index !== 'number') return item;
      if (generation?.variantBatchId && item.data.variantBatchId && generation.variantBatchId !== item.data.variantBatchId) return item;
      const currentStates = item.data.variantStates || [];
      const state = currentStates[index];
      if (!state || state.taskIds?.length && !state.taskIds.includes(input.taskId)) return item;
      const states = currentStates.map((variant, variantIndex) => variantIndex === index
        ? { ...variant, status: 'completed' as const, progress: 100, error: undefined, updatedAt: Date.now(), resultIds: [...new Set([...(variant.resultIds || []), node.id])] }
        : variant);
      const status = canvasVariantBatchStatus(states);
      return { ...item, data: { ...item.data, variantStates: states, status,
        statusLabel: status === 'completed' ? '视频变体生成完成' : status === 'failed' ? '部分视频变体失败' : '视频变体生成中' } };
    }) };
  }
  const outputs = urls.map((url, index) => createMedia('image', url, `生成图片 ${index + 1}`, {
    x: node.x + (node.type === 'media' ? 0 : nodeSize(node).w + 90) + (index % 2) * 400,
    y: node.y + Math.floor(index / 2) * 300,
  }, {
    role: node.type === 'prompt' ? 'Agent 生成结果' : '生成结果',
    ...(input.imageLayerSets?.[index] ? { layerSet: input.imageLayerSets[index]! } : {}),
    ...(node.data.imageOperation?.operation === 'outpaint' ? {
      imageOperation: node.data.imageOperation,
      nativeWidth: node.data.imageOperation.outputWidth,
      nativeHeight: node.data.imageOperation.outputHeight,
    } : {}),
    generation: node.data.generation ? { ...node.data.generation, taskId: input.taskId } : {
      kind: 'image', prompt: String(node.data.agentPrompt || node.data.prompt || node.data.text || ''),
      params: node.data.params || input.imageParams, parentNodeId: node.id, taskId: input.taskId, createdAt: Date.now(),
    },
  }));
  const next = mergeCanvasTaskImages(document, node.id, input.taskId, outputs);
  if (node.type !== 'prompt') return next;
  return { ...next, nodes: next.nodes.map((item) => item.id === node.id
    ? { ...item, data: { ...item.data, status: 'completed' as const, statusLabel: 'Agent 已回复', taskTracking: undefined, taskUpdatedAt: undefined, processingStartedAt: undefined } } : item) };
}

/** Mark an attached local-edit request as no longer actively generating. */
function markCanvasTaskMaskUnconfirmed(document: CanvasDocument, taskId: string, statusLabel: string) {
  const normalizedTaskId = String(taskId || '').trim();
  if (!normalizedTaskId) return document;
  let changed = false;
  const nodes = document.nodes.map((node) => {
    if (node.type !== 'media' || node.data.kind !== 'image'
      || node.data.mask?.taskId !== normalizedTaskId || node.data.mask.status !== 'running') return node;
    changed = true;
    return {
      ...node,
      data: {
        ...node.data,
        mask: {
          ...node.data.mask,
          status: 'unconfirmed' as const,
          error: statusLabel,
          updatedAt: Date.now(),
        },
      },
    };
  });
  return changed ? { ...document, nodes } : document;
}

/** End local observation without implying that the remote provider is still running. */
export function markCanvasTaskObservationEnded(document: CanvasDocument, input: {
  nodeIds?: readonly string[];
  taskId?: string;
  statusLabel: string;
  tracking: CanvasTaskTracking;
}) {
  const taskId = String(input.taskId || '').trim();
  const nodeIds = new Set(input.nodeIds || []);
  if (!taskId && !nodeIds.size) return document;
  const withMask = markCanvasTaskMaskUnconfirmed(document, taskId, input.statusLabel);
  let changed = withMask !== document;
  const nodes = withMask.nodes.map((node) => {
    if (node.type === 'generator') {
      const matchingIndices = (node.data.variantStates || []).flatMap((state, index) => {
        const currentTaskId = String(state.taskIds?.at(-1) || '').trim();
        const selectedById = nodeIds.has(node.id) && !taskId;
        return (taskId ? currentTaskId === taskId : selectedById && state.status === 'running')
          && state.status !== 'completed' ? [index] : [];
      });
      if (!matchingIndices.length) return node;
      const variantStates = (node.data.variantStates || []).map((state, index) => matchingIndices.includes(index)
        ? { ...state, status: 'failed' as const, taskTracking: input.tracking, progress: undefined,
          error: input.statusLabel, updatedAt: Date.now() }
        : state);
      const status = canvasVariantBatchStatus(variantStates);
      changed = true;
      const kind = node.data.kind === 'video' ? '视频' : '图片';
      return { ...node, data: { ...node.data, variantStates, status,
        statusLabel: status === 'completed' ? `${kind}变体生成完成`
          : status === 'failed' ? `部分${kind}变体失败` : `${kind}变体生成中`,
        ...(status === 'completed' || status === 'failed' ? { processingStartedAt: undefined } : {}) } };
    }
    const recordedIds = [node.data.jobId, node.data.generation?.taskId, node.data.upscaleRequestId]
      .map((value) => String(value || '').trim())
      .filter(Boolean);
    const selected = nodeIds.has(node.id) || Boolean(taskId && recordedIds.includes(taskId));
    if (!selected || (node.data.url && node.type !== 'upscale') || node.data.status === 'completed') return node;
    // A newer task may already own this node. Never let a late error mark it failed.
    if (taskId && recordedIds.length && !recordedIds.includes(taskId)) return node;
    if ((!taskId || !recordedIds.includes(taskId)) && !['queued', 'running'].includes(String(node.data.status || ''))) return node;
    changed = true;
    return {
      ...node,
      data: {
        ...node.data,
        ...(taskId && node.type === 'upscale'
          ? { upscaleRequestId: node.data.upscaleRequestId || taskId }
          : taskId ? { jobId: node.data.jobId || taskId } : {}),
        status: 'failed' as const,
        statusLabel: input.statusLabel,
        taskTracking: input.tracking,
        taskUpdatedAt: undefined,
        processingStartedAt: undefined,
        progress: undefined,
      },
    };
  });
  return changed ? { ...withMask, nodes } : withMask;
}

/** End a deliberately stopped local wait while preserving the original task for late-result recovery. */
export function stopCanvasTaskTracking(document: CanvasDocument, input: {
  nodeId: string;
  taskId: string;
  statusLabel: string;
}) {
  const node = nodeById(document, input.nodeId);
  if (!node || !canvasNodeCanStopTask(node, input.taskId)) return document;
  return markCanvasTaskObservationEnded(document, {
    nodeIds: [input.nodeId],
    taskId: input.taskId,
    statusLabel: input.statusLabel,
    tracking: 'stopped',
  });
}
