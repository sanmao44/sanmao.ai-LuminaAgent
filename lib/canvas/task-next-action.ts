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

/** Summarize the most useful next step without changing task ownership or state. */
export function deriveCanvasTaskNextAction(logs: readonly GenerationLog[], taskTrackingById?: CanvasTaskTrackingById): CanvasTaskNextAction {
  const unconfirmedLogs = logs.filter((log) =>
    log.status === 'error' && log.errorCode === 'provider_result_unconfirmed',
  );
  const needsCheck = unconfirmedLogs.length;
  if (needsCheck) {
    const hasAudio = unconfirmedLogs.some((log) => generationLogKind(log) === 'audio');
    return {
      kind: 'check',
      count: needsCheck,
      filter: 'attention',
      title: `有 ${needsCheck} 个结果待核对`,
      detail: hasAudio
        ? '服务商可能已接收配音请求；先检查音频节点和记录，再决定是否重试。'
        : '只读取原任务记录，确认前不会重复提交。',
      buttonLabel: '查看待确认',
    };
  }

  const stale = logs.filter((log) => generationLogNeedsAttention(log, Date.now(), taskTrackingById?.get(String(log.taskId || log.id || '').trim())));
  if (stale.length) {
    return {
      kind: 'stale',
      count: stale.length,
      filter: 'attention',
      title: `${stale.length} 个任务长时间没有回执`,
      detail: '先核对原任务或停止本机等待；服务商可能仍在处理，重试会创建新任务。',
      buttonLabel: '查看并处理',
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

  const running = logs.filter((log) => generationLogDisplayStatus(log, taskTrackingById?.get(String(log.taskId || log.id || '').trim())) === 'pending').length;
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
