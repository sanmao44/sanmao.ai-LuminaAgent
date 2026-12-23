import type { CangyuanMediaKind, CangyuanMediaTask } from '@/packages/contracts/cangyuan-media';
import type { CloneJob } from './clone/types';
import type { GenerationLog } from './generation-log';
import { GENERATE_TASKS_STORAGE_KEY } from './generate-tasks-storage';
import type { TaskResultRecord } from './task-result-sound';
import type { UpscaleTask } from './upscale-task-store';
import { listVideoTasksPage } from './video-task-client';
import { videoTaskStatus } from './video-task-output';
import type { VideoTask } from './video-task-store';

const MAX_ACTIVE_REFRESHES = 24;
const ACTIVE_STATES = new Set(['pending', 'queued', 'running', 'waiting', 'processing']);

function isTaskResultRecord(value: unknown): value is TaskResultRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/** Read the browser-persisted image-generation tasks used by the home surface. */
export function readLocalGenerateTaskResults(): TaskResultRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(GENERATE_TASKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isTaskResultRecord) : [];
  } catch {
    return [];
  }
}

async function readJson<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(45_000) });
  if (!response.ok) throw new Error('Task status is unavailable');
  return response.json() as Promise<T>;
}

async function refreshTask<T extends { id: string }>(endpoint: string, id: string): Promise<T | null> {
  try {
    const { task } = await readJson<{ task?: T }>(`${endpoint}/${encodeURIComponent(id)}?refresh=true`);
    return task?.id === id ? task : null;
  } catch {
    // A missing or unavailable detail must not discard the other results.
    return null;
  }
}

async function refreshActiveTasks<T extends { id: string; status: string }>(tasks: T[], endpoint: string) {
  const active = tasks.filter((task) => ACTIVE_STATES.has(task.status)).slice(0, MAX_ACTIVE_REFRESHES);
  const results = await Promise.all(active.map((task) => refreshTask<T>(endpoint, task.id)));
  const byId = new Map(results.flatMap((task) => task ? [[task.id, task] as const] : []));
  return tasks.map((task) => byId.get(task.id) ?? task);
}

export async function readVideoTaskResults() {
  const page = await listVideoTasksPage({ page: 1, pageSize: 100, source: 'all', media: 'video' });
  if (!page) return null;
  const project = (task: VideoTask): TaskResultRecord => ({
    ...task,
    status: task.status === 'cancelled' ? task.status : videoTaskStatus(task),
  });
  const latest = await refreshActiveTasks(page.tasks, '/api/video/tasks');
  return { initial: page.tasks.map(project), latest: latest.map(project) };
}

export async function readCangyuanTaskResults(kind: CangyuanMediaKind) {
  const endpoint = `/api/cangyuan/${kind}`;
  const { tasks } = await readJson<{ tasks: CangyuanMediaTask[] }>(`${endpoint}?limit=100`);
  if (!Array.isArray(tasks)) throw new Error('Media task list is unavailable');
  const latest = await refreshActiveTasks(tasks, `${endpoint}/tasks`);
  return { initial: tasks, latest };
}

export async function readCloneTaskResults() {
  const { jobs } = await readJson<{ jobs: CloneJob[] }>('/api/clone/jobs?limit=30');
  if (!Array.isArray(jobs)) throw new Error('Clone task list is unavailable');
  return jobs.filter((job) => job && typeof job.id === 'string').map((job) => ({
    ...job,
    // Re-rendering a clone can finish between two polls and keep the same job id.
    id: job.finishedAt ? `${job.id}:${job.finishedAt}` : job.id,
  }));
}

export async function refreshUpscaleTaskLogs(logs: readonly GenerationLog[]): Promise<TaskResultRecord[]> {
  const active = logs.filter((log) => log.status === 'pending' && log.mode === 'upscale').slice(0, MAX_ACTIVE_REFRESHES);
  const results = await Promise.all(active.map(async (log) => {
    const task = await refreshTask<UpscaleTask>('/api/upscale/tasks', log.taskId || log.id);
    return task ? [log.id, task] as const : null;
  }));
  const byLogId = new Map(results.filter((entry) => entry !== null));
  return logs.map((log) => {
    const task = byLogId.get(log.id);
    // Keep the log's identity so its later persisted completion is the same result.
    return task ? { ...log, ...task, id: log.id } : log;
  });
}

/** Poll each source independently so a slow provider does not delay other results. */
export function watchTaskResultSources(refreshers: readonly (() => Promise<void>)[], intervalMs: number) {
  const inFlight = new Set<() => Promise<void>>();
  function refresh() {
    if (document.visibilityState === 'hidden') return;
    for (const poll of refreshers) {
      if (inFlight.has(poll)) continue;
      inFlight.add(poll);
      void poll().catch(() => undefined).finally(() => inFlight.delete(poll));
    }
  }
  const whenVisible = () => {
    if (document.visibilityState === 'visible') refresh();
  };
  const timer = window.setInterval(refresh, intervalMs);
  document.addEventListener('visibilitychange', whenVisible);
  refresh();
  return () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', whenVisible);
  };
}
