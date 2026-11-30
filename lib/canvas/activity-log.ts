import type { GenerationLog } from "@/lib/generation-log";
import type { CanvasNode, CanvasTaskTracking } from "@/lib/canvas/types";

export type CanvasGenerationLogKind = "image" | "video" | "audio" | "llm";
<<<<<<< ours
export type CanvasTaskTrackingById = ReadonlyMap<string, CanvasTaskTracking>;
=======
export type CanvasTaskLogScope = "canvas" | "project" | "all";
>>>>>>> theirs

export const CANVAS_TASK_STALE_AFTER_MS = 15 * 60 * 1000;

export type CanvasActivityLog = {
  id: string;
  message: string;
  createdAt: string;
  type: "canvas" | "generation" | "agent" | "asset" | "project" | "system";
  status: "ok" | "error";
  /** Optional navigation target captured when the activity is created. */
  taskId?: string;
  nodeId?: string;
};

export type CanvasActivityTarget = Pick<CanvasActivityLog, "taskId" | "nodeId">;

export type CanvasActivityEmptyState = {
  title: string;
  detail: string;
  taskScope: "canvas" | "project" | "all" | null;
};

export function deriveCanvasActivityEmptyState(
  currentCanvasTaskCount: number,
  projectTaskCount: number,
  totalTaskCount: number,
): CanvasActivityEmptyState {
  if (currentCanvasTaskCount > 0) {
    return {
      title: "本次会话暂无独立画布操作",
      detail: `当前画布有 ${currentCanvasTaskCount} 条创作任务记录，可在任务视图查看结果与恢复操作。`,
      taskScope: "canvas",
    };
  }

  if (projectTaskCount > 0) {
    return {
      title: "本次会话暂无独立画布操作",
      detail: `当前项目有 ${projectTaskCount} 条创作任务记录，可在任务视图查看结果与恢复操作。`,
      taskScope: "project",
    };
  }

  if (totalTaskCount > 0) {
    return {
      title: "本项目暂无画布操作记录",
      detail: `其他项目有 ${totalTaskCount - projectTaskCount} 条创作任务记录，可切换范围查看。`,
      taskScope: "all",
    };
  }

  return {
    title: "暂无活动记录",
    detail: "生成历史会显示在任务视图；导入素材或整理画布后的操作会记录在这里。",
    taskScope: null,
  };
}

export function canvasActivityTarget(log: Pick<CanvasActivityLog, "taskId" | "nodeId">): CanvasActivityTarget | null {
  const taskId = String(log.taskId || "").trim();
  const nodeId = String(log.nodeId || "").trim();
  return taskId || nodeId ? { ...(taskId ? { taskId } : {}), ...(nodeId ? { nodeId } : {}) } : null;
}

export type CanvasActivityNavigation =
  | { kind: "node"; nodeId: string }
  | { kind: "task"; log: GenerationLog }
  | { kind: "none" };

export function resolveCanvasActivityNavigation(
  activity: Pick<CanvasActivityLog, "taskId" | "nodeId">,
  taskLogs: GenerationLog[],
): CanvasActivityNavigation {
  const target = canvasActivityTarget(activity);
  if (target?.nodeId) return { kind: "node", nodeId: target.nodeId };
  if (target?.taskId) {
    const log = taskLogs.find((item) => String(item.taskId || item.id).trim() === target.taskId);
    if (log) return { kind: "task", log };
  }
  return { kind: "none" };
}

export function canvasTaskBelongsToProject(
  log: Pick<GenerationLog, "id" | "projectId" | "canvasId" | "nodeId" | "taskId">,
  scope: {
    projectId?: string;
    canvasId?: string;
    nodeIds?: ReadonlySet<string>;
    taskIds?: ReadonlySet<string>;
  },
) {
  const projectId = scope.projectId?.trim();
  const canvasId = scope.canvasId?.trim();
  const nodeId = String(log.nodeId || "").trim();
  const taskId = String(log.taskId || log.id || "").trim();
  return Boolean(
    (projectId && log.projectId === projectId) ||
    (canvasId && log.canvasId === canvasId) ||
    (nodeId && scope.nodeIds?.has(nodeId)) ||
    (taskId && scope.taskIds?.has(taskId)),
  );
}

<<<<<<< ours
/** Project persisted Canvas failures that have no matching server task log. */
=======
export function canvasTaskBelongsToCanvas(
  log: Pick<GenerationLog, "id" | "canvasId" | "nodeId" | "taskId">,
  scope: { canvasId?: string; nodeIds?: ReadonlySet<string>; taskIds?: ReadonlySet<string> },
) {
  const canvasId = scope.canvasId?.trim();
  if (!canvasId) return false;
  if (log.canvasId) return log.canvasId === canvasId;
  const nodeId = String(log.nodeId || "").trim();
  const taskId = String(log.taskId || log.id || "").trim();
  return Boolean((nodeId && scope.nodeIds?.has(nodeId)) || (taskId && scope.taskIds?.has(taskId)));
}

export function canvasTaskBelongsToCurrentCanvas(
  log: Pick<GenerationLog, "id" | "canvasId" | "nodeId" | "taskId" | "source">,
  scope: { canvasId?: string; nodeIds?: ReadonlySet<string>; taskIds?: ReadonlySet<string> },
) {
  const canvasId = scope.canvasId?.trim();
  if (!canvasId || (log.canvasId && log.canvasId !== canvasId)) return false;
  if (log.nodeId && scope.nodeIds?.has(log.nodeId)) return true;
  const taskId = String(log.taskId || log.id || "").trim();
  if (taskId && scope.taskIds?.has(taskId)) return true;
  const isProjectedNodeFailure = log.source === "canvas"
    && /^(?:canvas-node-failure-|canvas-variant-failure-)/.test(log.id);
  return isProjectedNodeFailure
    && Boolean(log.nodeId && scope.nodeIds?.has(log.nodeId));
}

export function filterCanvasTaskLogsByScope(
  logs: readonly GenerationLog[],
  taskScope: CanvasTaskLogScope,
  scope: { projectId?: string; canvasId?: string; nodeIds?: ReadonlySet<string>; taskIds?: ReadonlySet<string> },
) {
  if (taskScope === "all") return [...logs];
  if (taskScope === "project") return logs.filter((log) => canvasTaskBelongsToProject(log, scope));
  return logs.filter((log) => canvasTaskBelongsToCurrentCanvas(log, scope));
}

function normalizedId(value: unknown) {
  return String(value || "").trim();
}

function taskIdForLog(log: Pick<GenerationLog, "id" | "taskId">) {
  return normalizedId(log.taskId || log.id);
}

function nodeTaskHistoryIds(node: CanvasNode) {
  return new Set([
    node.data.jobId,
    node.data.generation?.taskId,
    node.data.upscaleRequestId,
    node.data.recoveryTaskId,
    ...(node.data.variantStates || []).flatMap((state) => state.taskIds || []),
  ].map(normalizedId).filter(Boolean));
}

function latestVariantTaskId(state: NonNullable<CanvasNode["data"]["variantStates"]>[number]) {
  return (state.taskIds || []).map(normalizedId).filter(Boolean).at(-1) || "";
}

function nodeOwnsTaskHistory(node: CanvasNode, taskId: string, nodeId?: string) {
  if (nodeId) return node.id === nodeId;
  return Boolean(taskId && nodeTaskHistoryIds(node).has(taskId));
}

export function canvasTaskNodeForHistory(
  nodes: readonly CanvasNode[],
  log: Pick<GenerationLog, "id" | "taskId" | "nodeId" | "source">,
) {
  const taskId = taskIdForLog(log);
  const nodeId = normalizedId(log.nodeId);
  return nodes.find((node) => nodeOwnsTaskHistory(node, taskId, nodeId));
}

function canvasFailureLog(node: CanvasNode, scope: { projectId?: string; canvasId?: string }, input: {
  taskId?: string;
  syntheticId?: string;
  error?: string;
  createdAt?: number;
  unconfirmed?: boolean;
} = {}): GenerationLog {
  const data = node.data;
  const taskId = normalizedId(input.taskId || data.generation?.taskId || data.jobId || data.upscaleRequestId);
  const id = taskId || normalizedId(input.syntheticId) || `canvas-node-failure-${node.id}`;
  const createdAtValue = input.createdAt ?? data.generation?.createdAt ?? data.speechGeneration?.createdAt
    ?? data.processingStartedAt ?? data.taskUpdatedAt ?? 0;
  const kind = data.kind === "video" || data.kind === "audio" ? data.kind : node.type === "upscale" ? "image" : data.kind || "image";
  const mode: GenerationLog["mode"] = node.type === "prompt"
    ? "agent"
    : node.type === "upscale" || data.generation?.operation === "upscale"
      ? "upscale"
      : kind === "video" || kind === "audio"
        ? kind
        : data.generation?.operation === "edit" ? "edit" : "generate";
  const prompt = String(data.generation?.prompt || data.agentPrompt || data.prompt || data.text || data.name || "").trim();
  return {
    id,
    taskId: id,
    createdAt: new Date(Number(createdAtValue) || 0).toISOString(),
    status: "error",
    ...(input.unconfirmed ? { errorCode: "provider_result_unconfirmed" } : {}),
    mode,
    ...(node.type === "prompt" ? { taskKind: "llm" as const } : {}),
    ...(kind === "image" || kind === "video" || kind === "audio" ? { mediaKind: kind } : {}),
    source: "canvas",
    prompt,
    ...(data.generation?.operation ? { operation: data.generation.operation === "upscale" ? "generate" as const : data.generation.operation } : {}),
    ...(data.model || data.generation?.params?.model ? { modelName: data.model || data.generation?.params?.model } : {}),
    ...(data.providerName ? { providerName: data.providerName } : {}),
    ...(scope.projectId ? { projectId: scope.projectId } : {}),
    ...(scope.canvasId ? { canvasId: scope.canvasId } : {}),
    nodeId: node.id,
    ...(data.generation?.durationMs ? { durationMs: data.generation.durationMs } : {}),
    error: input.error || data.statusLabel || (input.unconfirmed ? "结果状态待确认" : "画布任务失败"),
  };
}

function logKeys(log: Pick<GenerationLog, "id" | "taskId">) {
  return [...new Set([normalizedId(log.id), normalizedId(log.taskId)].filter(Boolean))];
}

function hasMatchingLog(logs: readonly GenerationLog[], taskIds: readonly string[], kind: CanvasGenerationLogKind) {
  const ids = new Set(taskIds);
  return logs.some((log) => generationLogKind(log) === kind && logKeys(log).some((id) => ids.has(id)));
}

function canvasNodeFailureForTask(log: GenerationLog, node: CanvasNode) {
  if (log.errorCode === "provider_result_unconfirmed") return null;
  const taskId = taskIdForLog(log);
  const nodeTaskIds = nodeTaskHistoryIds(node);
  const syntheticNodeFailure = log.source === "canvas"
    && /^(?:canvas-node-failure-|canvas-variant-failure-)/.test(log.id);
  if (nodeTaskIds.size && !nodeTaskIds.has(taskId) && !syntheticNodeFailure) return null;
  if (node.data.taskTracking === "stale" || node.data.taskTracking === "stopped") return null;

  if (node.type === "generator") {
    const state = node.data.variantStates?.find((item) => item.taskIds?.some((id) => normalizedId(id) === taskId));
    if (state) {
      if (latestVariantTaskId(state) !== taskId) return null;
      return state.status === "failed" ? state.error || "画布中的变体任务失败" : null;
    }
    const syntheticPrefix = `canvas-variant-failure-${node.id}-`;
    if (log.id.startsWith(syntheticPrefix)) {
      const index = Number(log.id.slice(syntheticPrefix.length));
      const stateWithoutTaskId = Number.isInteger(index) ? node.data.variantStates?.[index] : undefined;
      return stateWithoutTaskId?.status === "failed" ? stateWithoutTaskId.error || "画布中的变体任务失败" : null;
    }
    if (node.data.variantStates?.length) return null;
  }

  return node.data.status === "failed" && !node.data.url
    ? node.data.statusLabel || "画布中未收到生成结果"
    : null;
}

/** Project persisted Canvas failures and uncertain outcomes absent from server logs. */
>>>>>>> theirs
export function canvasFailureTaskLogs(
  logs: readonly GenerationLog[],
  nodes: readonly CanvasNode[],
  scope: { projectId?: string; canvasId?: string } = {},
): GenerationLog[] {
<<<<<<< ours
  const loggedTaskIds = new Set(logs.flatMap((log) => [log.id, log.taskId || ""]));
  const loggedNodeIds = new Set(logs.map((log) => String(log.nodeId || "").trim()).filter(Boolean));

  return nodes.flatMap((node) => {
    const data = node.data;
    if (data.status !== "failed" || data.taskTracking === "stale" || data.taskTracking === "stopped" || data.url) return [];
    if (loggedNodeIds.has(node.id)) return [];

    const taskId = String(data.generation?.taskId || data.jobId || data.upscaleRequestId || "").trim();
    if (taskId && loggedTaskIds.has(taskId)) return [];

    const id = taskId || `canvas-node-failure-${node.id}`;
    const createdAtValue = data.generation?.createdAt || data.speechGeneration?.createdAt || data.processingStartedAt || data.taskUpdatedAt || 0;
    const createdAt = new Date(Number(createdAtValue) || 0).toISOString();
    const kind = data.kind === "video" || data.kind === "audio" ? data.kind : node.type === "upscale" ? "image" : data.kind || "image";
    const mode: GenerationLog["mode"] = node.type === "prompt"
      ? "agent"
      : node.type === "upscale" || data.generation?.operation === "upscale"
        ? "upscale"
        : kind === "video" || kind === "audio"
          ? kind
          : data.generation?.operation === "edit" ? "edit" : "generate";
    const prompt = String(data.generation?.prompt || data.agentPrompt || data.prompt || data.text || data.name || "").trim();

    return [{
      id,
      taskId: id,
      createdAt,
      status: "error",
      mode,
      ...(node.type === "prompt" ? { taskKind: "llm" as const } : {}),
      ...(kind === "image" || kind === "video" || kind === "audio" ? { mediaKind: kind } : {}),
      source: "canvas",
      prompt,
      ...(data.generation?.operation ? { operation: data.generation.operation === "upscale" ? "generate" as const : data.generation.operation } : {}),
      ...(data.model || data.generation?.params?.model ? { modelName: data.model || data.generation?.params?.model } : {}),
      ...(data.providerName ? { providerName: data.providerName } : {}),
      ...(scope.projectId ? { projectId: scope.projectId } : {}),
      ...(scope.canvasId ? { canvasId: scope.canvasId } : {}),
      nodeId: node.id,
      ...(data.generation?.durationMs ? { durationMs: data.generation.durationMs } : {}),
      error: data.statusLabel || "画布任务失败",
    }];
  });
=======
  const projectFailure = (node: CanvasNode, input: Parameters<typeof canvasFailureLog>[2] = {}) => {
    const record = canvasFailureLog(node, scope, input);
    return hasMatchingLog(logs, logKeys(record), generationLogKind(record)) ? [] : [record];
  };

  return nodes.flatMap((node) => {
    const data = node.data;
    if (node.type === "generator" && data.variantStates?.length) {
      return data.variantStates.flatMap((state, index) => {
        if (state.status !== "failed") return [];
        const taskId = latestVariantTaskId(state);
        return projectFailure(node, {
          ...(taskId ? { taskId } : { syntheticId: `canvas-variant-failure-${node.id}-${index}` }),
          error: state.error || `第 ${index + 1} 个变体失败`,
          createdAt: state.updatedAt,
        });
      });
    }
    if (data.status !== "failed" || data.url) return [];
    const taskId = normalizedId(data.generation?.taskId || data.jobId || data.upscaleRequestId);
    const unconfirmed = data.taskTracking === "stale" || data.taskTracking === "stopped";
    return projectFailure(node, { taskId, unconfirmed });
  });
}

function dedupeTaskLogs(logs: readonly GenerationLog[]) {
  const seen = new Set<string>();
  return logs.filter((log) => {
    const taskId = taskIdForLog(log);
    const key = taskId ? taskId + "|" + generationLogKind(log) : "";
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Enrich server records from the live canvas, then add missing persisted node failures. */
export function projectCanvasTaskLogs(
  logs: readonly GenerationLog[],
  nodes: readonly CanvasNode[],
  scope: { projectId?: string; canvasId?: string } = {},
) {
  const enriched = dedupeTaskLogs(logs.map((log) => {
    const node = canvasTaskNodeForHistory(nodes, log);
    if (!node) return log;
    const failure = canvasNodeFailureForTask(log, node);
    const taskId = taskIdForLog(log);
    const taskSucceededOnCanvas = generationLogKind(log) !== "llm" && (node.type === "generator"
      ? node.data.variantStates?.some((state) => state.status === "completed" && latestVariantTaskId(state) === taskId)
      : Boolean(node.data.url && [node.data.jobId, node.data.generation?.taskId, node.data.upscaleRequestId]
        .some((id) => normalizedId(id) === taskId)));
    return {
      ...log,
      ...(failure ? {
        status: "error" as const,
        error: failure,
        ...(log.status === "success" ? { errorCode: "canvas_result_missing" } : {}),
      } : {}),
      ...(taskSucceededOnCanvas ? { status: "success" as const, error: undefined, errorCode: undefined } : {}),
      ...(log.projectId || !scope.projectId ? {} : { projectId: scope.projectId }),
      ...(log.canvasId || !scope.canvasId ? {} : { canvasId: scope.canvasId }),
      ...(log.nodeId || !node ? {} : { nodeId: node.id }),
    };
  }));
  return dedupeTaskLogs([...enriched, ...canvasFailureTaskLogs(enriched, nodes, scope)])
    .sort((left, right) => (Date.parse(right.createdAt) || 0) - (Date.parse(left.createdAt) || 0));
}

export function canvasTaskIsCurrentFailure(log: GenerationLog, nodes: readonly CanvasNode[]) {
  const node = canvasTaskNodeForHistory(nodes, log);
  if (!node || log.errorCode === "provider_result_unconfirmed") return false;
  const taskId = taskIdForLog(log);
  const nodeTaskIds = nodeTaskHistoryIds(node);
  const syntheticNodeFailure = log.source === "canvas"
    && /^(?:canvas-node-failure-|canvas-variant-failure-)/.test(log.id);
  if (nodeTaskIds.size && !nodeTaskIds.has(taskId) && !syntheticNodeFailure) return false;
  if (node.type === "generator") {
    const state = node.data.variantStates?.find((item) => item.taskIds?.some((id) => normalizedId(id) === taskId));
    if (state && latestVariantTaskId(state) !== taskId) return false;
    if (state?.status === "completed") return false;
    if (state?.status === "failed") return true;
    if (node.data.variantStates?.length && !syntheticNodeFailure) return generationLogDisplayStatus(log) === "error";
  } else if (node.data.url || node.data.status === "completed") {
    return false;
  }
  return generationLogDisplayStatus(log) === "error"
    || Boolean(canvasNodeFailureForTask(log, node));
>>>>>>> theirs
}

export function generationLogKind(log: GenerationLog): CanvasGenerationLogKind {
  if (log.taskKind === "llm" || log.mode === "llm") return "llm";
  if (log.mediaKind) return log.mediaKind;
  if (log.mode === "video") return "video";
  if (log.mode === "audio") return "audio";
  return "image";
}

/** Read persisted local observation state for exact task ids, including batch variants. */
export function canvasTaskTrackingById(nodes: readonly CanvasNode[]) {
  const tracking = new Map<string, CanvasTaskTracking>();
  const retain = (taskId: unknown, value: CanvasTaskTracking | undefined) => {
    const id = String(taskId || "").trim();
    if (!id || !value) return;
    tracking.set(id, value);
  };
  for (const node of nodes) {
    if (node.data.taskTracking) {
      retain(node.data.jobId || node.data.generation?.taskId || node.data.upscaleRequestId, node.data.taskTracking);
    }
    for (const state of node.data.variantStates || []) {
      // A variant state describes its latest attempt. Older task IDs remain in
      // the audit trail, but must not inherit the latest attempt's local state.
      retain(state.taskIds?.at(-1), state.taskTracking);
    }
  }
  return tracking;
}

export function generationLogTaskWaitNote(
  log: GenerationLog,
  taskTracking?: CanvasTaskTracking,
  now = Date.now(),
) {
  const resultUnconfirmed = log.status === "error" && log.errorCode === "provider_result_unconfirmed";
  if (log.status !== "pending" && !resultUnconfirmed) return undefined;
  if (log.status === "pending" && taskTracking === "stopped") return "已停止画布中的等待；服务商状态未知，稍后仍可能收到结果";
  if (log.status === "pending" && taskTracking === "stale") return "本机等待已结束，结果待核对；服务商可能仍在处理";
  const kind = generationLogKind(log);
  if (resultUnconfirmed) {
    return kind === "image"
      ? "服务商可能已接收，结果待核对；不会重复提交"
      : "服务商可能已接收，请先检查音频素材和生成记录，再决定是否重试";
  }
  if (log.status !== "pending") return undefined;
  return generationLogNeedsAttention(log, now)
    ? generationLogDuration(log, now) + " 未收到完成回执；服务商可能仍在处理"
    : "正在等待服务商返回结果";
}

export function filterCanvasGenerationLogs(
  logs: GenerationLog[],
  filters: {
    status?: "all" | GenerationLog["status"] | "recoverable" | "attention";
    media?: "all" | CanvasGenerationLogKind;
    query?: string;
    activeTaskIds?: ReadonlySet<string>;
    recoverableTaskIds?: ReadonlySet<string>;
<<<<<<< ours
    taskTrackingById?: CanvasTaskTrackingById;
=======
    currentFailureLogIds?: ReadonlySet<string>;
>>>>>>> theirs
  },
) {
  const normalized = filters.query?.trim().toLowerCase() || "";
  return logs.filter((log) => {
    const taskId = String(log.taskId || log.id || "").trim();
    const taskTracking = filters.taskTrackingById?.get(taskId);
    const displayStatus = generationLogDisplayStatus(log, taskTracking);
    const needsAttention = generationLogNeedsAttention(log, Date.now(), taskTracking);
    const matchesStatus = !filters.status || filters.status === "all"
      || (filters.status === "recoverable"
        ? filters.recoverableTaskIds?.has(log.id) === true
        : filters.status === "attention"
          ? needsAttention
          : filters.status === "pending"
<<<<<<< ours
            ? displayStatus === "pending" && !needsAttention
              && (!filters.activeTaskIds || filters.activeTaskIds.has(taskId))
          : displayStatus === filters.status);
=======
            ? generationLogDisplayStatus(log) === "pending"
              && log.errorCode !== "provider_result_unconfirmed"
              && !generationLogNeedsAttention(log)
              && (!filters.activeTaskIds || filters.activeTaskIds.has(String(log.taskId || log.id).trim()))
          : generationLogDisplayStatus(log) === filters.status
            && (filters.status !== "error" || !filters.currentFailureLogIds || filters.currentFailureLogIds.has(log.id)));
>>>>>>> theirs
    const matchesMedia = !filters.media || filters.media === "all" || generationLogKind(log) === filters.media;
    const matchesQuery = !normalized
      || `${log.prompt} ${log.presetName || ""} ${log.modelName || ""} ${log.providerName || ""}`
        .toLowerCase()
        .includes(normalized);
    return matchesStatus && matchesMedia && matchesQuery;
  });
}

export function generationLogKindLabel(log: GenerationLog) {
  const kind = generationLogKind(log);
  return kind === "llm" ? "LLM" : kind === "video" ? "视频" : kind === "audio" ? "音频" : "图片";
}

/** Keep the optional native Search/Fetch count compact in Canvas task metadata. */
export function generationLogWebSearchRequestLabel(log: Pick<GenerationLog, "webSearchRequestCount">) {
  const count = log.webSearchRequestCount;
  return typeof count === "number" && Number.isFinite(count) && count > 0
    ? ` · 搜索/抓取 ${Math.round(count)} 次`
    : "";
}

export function generationLogStatusLabel(status: GenerationLog["status"]) {
  return status === "pending" ? "进行中" : status === "success" ? "成功" : "失败";
}

export function displayGenerationLogStatus<T extends string>(
  log: { status: T; errorCode?: string },
): T | "unconfirmed";
export function displayGenerationLogStatus<T extends string>(
  log: { status?: T; errorCode?: string },
): T | "unconfirmed" | undefined;
export function displayGenerationLogStatus<T extends string>(
  log: { status?: T; errorCode?: string },
): T | "unconfirmed" | undefined {
  return log.status === "error" && log.errorCode === "provider_result_unconfirmed"
    ? "unconfirmed"
    : log.status;
}

export type GenerationLogDisplayStatus = GenerationLog["status"] | "unconfirmed";

export function generationLogDisplayStatus(
  log: Pick<GenerationLog, "status" | "errorCode">,
  taskTracking?: CanvasTaskTracking,
): GenerationLogDisplayStatus {
  if (taskTracking && log.status === "pending") return "unconfirmed";
  return log.status === "error" && log.errorCode === "provider_result_unconfirmed"
    ? "unconfirmed"
    : log.status;
}

export function generationLogNeedsAttention(
  log: Pick<GenerationLog, "status" | "errorCode" | "createdAt">,
  now = Date.now(),
  taskTracking?: CanvasTaskTracking,
) {
  if (taskTracking && log.status === "pending") return true;
  const status = generationLogDisplayStatus(log);
  if (status === "unconfirmed") return true;
  if (status !== "pending") return false;
  const createdAt = Date.parse(log.createdAt);
  return Number.isFinite(createdAt) && now - createdAt >= CANVAS_TASK_STALE_AFTER_MS;
}

export function generationLogDuration(log: GenerationLog, now = Date.now(), taskTracking?: CanvasTaskTracking) {
  if (taskTracking && log.status === "pending") return "未核验";
  if (generationLogDisplayStatus(log) === "pending") {
    if (!generationLogNeedsAttention(log, now)) return "计时中";
    const elapsedSeconds = Math.max(0, Math.floor((now - Date.parse(log.createdAt)) / 1000));
    const hours = Math.floor(elapsedSeconds / 3600);
    const minutes = Math.floor((elapsedSeconds % 3600) / 60);
    const seconds = elapsedSeconds % 60;
    const elapsed = hours > 0
      ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
      : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    return `等待 ${elapsed}`;
  }
  if (generationLogDisplayStatus(log) === "unconfirmed" && log.durationMs == null) return "未核验";
  if (log.durationMs == null) return "未记录";
  return `${(log.durationMs / 1000).toFixed(1)}s`;
}

export function generationLogOutputUrls(log: GenerationLog) {
  const kind = generationLogKind(log);
  return kind === "video"
    ? log.videoUrls || []
    : kind === "audio"
      ? (log.audioUrl ? [log.audioUrl] : [])
      : kind === "llm"
        ? []
        : log.imageUrls || [];
}
