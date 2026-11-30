import type { GenerationLog } from '@/lib/generation-log';
import { generationLogDisplayStatus, generationLogKind, generationLogNeedsAttention, type CanvasTaskTrackingById } from './activity-log';
import { restorableCanvasTaskLogs } from './task-context-recovery';

export type CanvasTaskNextAction = {
  kind: 'check' | 'stale' | 'restore' | 'running' | 'ready';
  count: number;
  filter: 'pending' | 'attention' | 'error' | 'recoverable' | null;
  title: string;
  detail: string;
  buttonLabel: string;
};

type CanvasTaskNextActionScope = {
  activeTaskIds?: ReadonlySet<string>;
  attachedTaskIds?: ReadonlySet<string>;
  taskTrackingById?: CanvasTaskTrackingById;
};

function normalizeScope(
  value: CanvasTaskTrackingById | CanvasTaskNextActionScope | undefined,
): CanvasTaskNextActionScope {
  if (!value) return {};
  if (typeof (value as CanvasTaskTrackingById).get === 'function') {
    return { taskTrackingById: value as CanvasTaskTrackingById };
  }
  return value as CanvasTaskNextActionScope;
}

/** Summarize the most useful next step without changing task ownership or state. */
export function deriveCanvasTaskNextAction(
  logs: readonly GenerationLog[],
  scopeOrTracking?: CanvasTaskTrackingById | CanvasTaskNextActionScope,
): CanvasTaskNextAction {
  const scope = normalizeScope(scopeOrTracking);
  const taskTrackingById = scope.taskTrackingById;
  const taskIdFor = (log: GenerationLog) => String(log.taskId || log.id || '').trim();
  const unconfirmedLogs = logs.filter((log) =>
    log.status === 'error' && log.errorCode === 'provider_result_unconfirmed',
  );
  const needsCheck = unconfirmedLogs.length;
  if (needsCheck) {
    const hasAudio = unconfirmedLogs.some((log) => generationLogKind(log) === 'audio');
    const detachedCount = scope.attachedTaskIds
      ? unconfirmedLogs.filter((log) => !scope.attachedTaskIds?.has(taskIdFor(log))).length
      : 0;
    const activeCount = scope.activeTaskIds
      ? unconfirmedLogs.filter((log) => scope.activeTaskIds?.has(taskIdFor(log))).length
      : needsCheck;
    const allDetached = detachedCount === needsCheck;
    const noneActive = activeCount === 0;
    return {
      kind: 'check',
      count: needsCheck,
      filter: 'attention',
      title: allDetached
        ? `有 ${needsCheck} 条历史结果待核对`
        : `有 ${needsCheck} 条结果待核对`,
      detail: allDetached
        ? '对应节点已不在当前画布；记录仅用于核对，不占用画布等待队列。'
        : noneActive
          ? `画布中没有正在等待的对应任务；${hasAudio ? '配音' : '生成'}记录只供核对，不会重新提交。`
          : detachedCount
            ? `其中 ${detachedCount} 条已脱离当前画布；记录仅用于核对，不占用画布等待队列。${hasAudio ? '配音结果也不会自动重提。' : ''}`
            : hasAudio
              ? '服务商可能已接收配音请求；先检查音频节点和记录，再决定是否重试。'
              : '只读取原任务记录，确认前不会重复提交。',
      buttonLabel: allDetached ? '查看历史记录' : '查看待核对',
    };
  }

  const now = Date.now();
  const stale = logs.filter((log) => generationLogNeedsAttention(
    log,
    now,
    taskTrackingById?.get(taskIdFor(log)),
  ));
  if (stale.length) {
    const detachedCount = scope.attachedTaskIds
      ? stale.filter((log) => !scope.attachedTaskIds?.has(taskIdFor(log))).length
      : 0;
    const allDetached = detachedCount === stale.length;
    const activeCount = scope.activeTaskIds
      ? stale.filter((log) => scope.activeTaskIds?.has(taskIdFor(log))).length
      : stale.length;
    const noneActive = activeCount === 0;
    return {
      kind: 'stale',
      count: stale.length,
      filter: 'attention',
      title: allDetached
        ? `${stale.length} 条历史记录长时间没有回执`
        : noneActive ? `${stale.length} 条结果记录长时间没有回执` : `${stale.length} 个任务长时间没有回执`,
      detail: allDetached
        ? '原画布节点已不存在；记录保留供核对，不再表示当前画布仍有任务。'
        : noneActive
          ? '画布中没有正在等待的对应任务；可核对原记录，重试会创建新任务。'
          : '先核对原任务或停止本机等待；服务商可能仍在处理，重试会创建新任务。',
      buttonLabel: allDetached ? '查看历史记录' : noneActive ? '查看待核对' : '查看并处理',
    };
  }

  const restorable = restorableCanvasTaskLogs(logs).length;
  if (restorable) {
    return {
      kind: 'restore',
      count: restorable,
      filter: 'recoverable',
      title: `有 ${restorable} 个失败任务可恢复`,
      detail: '带回已保存参数成为可编辑草稿，检查后再提交。',
      buttonLabel: '查看可恢复',
    };
  }

  const running = logs.filter((log) => generationLogDisplayStatus(
    log,
    taskTrackingById?.get(taskIdFor(log)),
  ) === 'pending'
    && (!scope.activeTaskIds || scope.activeTaskIds.has(taskIdFor(log)))).length;
  if (running) {
    return {
      kind: 'running',
      count: running,
      filter: 'pending',
      title: `${running} 个任务在后台处理中`,
      detail: '可以继续编辑画布，结果完成后会自动归档。',
      buttonLabel: '查看进行中',
    };
  }

  return {
    kind: 'ready',
    count: 0,
    filter: null,
    title: '任务链路已就绪',
    detail: '没有需要处理的异常任务。',
    buttonLabel: '查看全部',
  };
}
