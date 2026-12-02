import { TaskRuntime } from '@/packages/task-runtime/runtime';
import type { VideoTaskStatus } from './video-task-store';

export const VIDEO_TASK_STALE_AFTER_MS = 2 * 60 * 60 * 1000;

/** The result deadline begins when the provider accepts the task. */
export function isStaleVideoTask(task: { createdAt: string; startedAt?: string; providerTaskId?: string; resultRecoveryStartedAt?: number }, now = Date.now()) {
  const acceptedAt = task.resultRecoveryStartedAt ?? (Date.parse(task.startedAt || '') || Date.parse(task.createdAt));
  return Boolean(task.providerTaskId?.trim())
    && Number.isFinite(acceptedAt)
    && now - acceptedAt > VIDEO_TASK_STALE_AFTER_MS;
}

/** Compatibility adapter from video task statuses to the stable Task Runtime. */
export const videoTaskRuntime = new TaskRuntime<VideoTaskStatus>((status) => {
  if (status === 'done') return 'succeeded';
  return status;
});

/** Keep the legacy API's ability to retry completed video tasks. */
export function canRetryVideoTask(status: VideoTaskStatus) {
  return videoTaskRuntime.canRetry(status) || videoTaskRuntime.state(status) === 'succeeded';
}
