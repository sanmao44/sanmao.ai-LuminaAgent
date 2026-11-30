export type TaskResultOutcome = 'success' | 'failure';

export type TaskResultRecord = Readonly<{
  id?: unknown;
  taskId?: unknown;
  status?: unknown;
  stage?: unknown;
  state?: unknown;
  phase?: unknown;
  errorCode?: unknown;
  error?: unknown;
  cancelled?: unknown;
  canceled?: unknown;
  cancelRequested?: unknown;
}>;

const CANCELLED_STATES = new Set(['cancelled', 'canceled', 'cancel', 'aborted']);
const SUCCESS_STATES = new Set(['success', 'succeeded', 'done', 'complete', 'completed', 'finished']);
const FAILURE_STATES = new Set(['error', 'failed', 'failure', 'rejected', 'expired', 'blocked', 'denied']);
const CANCELLED_MESSAGES = new Set([
  '已取消',
  '用户已取消',
  '任务已取消',
  '任务已取消，已停止等待服务商返回',
  '高清任务已取消',
  '本轮 agent 已停止',
  'agent_cancelled',
  'generation_cancelled',
]);

function normalized(value: unknown) {
  return String(value ?? '').trim().toLowerCase();
}

/** Convert persisted and legacy task statuses into the two audible outcomes. */
export function taskResultOutcome(record: TaskResultRecord): TaskResultOutcome | null {
  const statuses = [record.status, record.stage, record.state, record.phase].map(normalized);
  const errorCode = normalized(record.errorCode);
  if (statuses.some((status) => CANCELLED_STATES.has(status))
    || [record.cancelled, record.canceled, record.cancelRequested].some((value) => normalized(value) === 'true')
    || /(?:^|_)(?:cancelled|canceled|aborted)(?:_by_user)?$/.test(errorCode)
    || errorCode === 'abort_err' || errorCode === 'aborterror') return null;
  // Prefer the primary field when two terminal statuses conflict. An active
  // status in one projection must not hide a terminal status in another.
  for (const status of statuses) {
    if (SUCCESS_STATES.has(status)) return 'success';
    if (FAILURE_STATES.has(status)) {
      const message = normalized(record.error).replace(/[。.!！]+$/, '');
      return CANCELLED_MESSAGES.has(message) ? null : 'failure';
    }
  }
  return null;
}

/** Build the current terminal-result snapshot, keyed by the stable task id. */
export function taskResultOutcomes(records: readonly TaskResultRecord[]) {
  const outcomes = new Map<string, TaskResultOutcome>();
  for (const record of records) {
    const id = String(record.id ?? '').trim() || String(record.taskId ?? '').trim();
    const outcome = taskResultOutcome(record);
    if (id && outcome) outcomes.set(id, outcome);
  }
  return outcomes;
}

/** Return only terminal results that changed since the previous snapshot. */
export function changedTaskResultOutcomes(
  previous: ReadonlyMap<string, TaskResultOutcome>,
  current: ReadonlyMap<string, TaskResultOutcome>,
) {
  return [...current.entries()]
    .filter(([id, outcome]) => previous.get(id) !== outcome)
    .map(([id, outcome]) => ({ id, outcome }));
}

export type AnnouncedTaskResult = { outcome: TaskResultOutcome; at: number };

/** Suppress duplicate reports when the same task is visible through several histories. */
export function shouldAnnounceTaskResult(
  announced: Map<string, AnnouncedTaskResult>,
  id: unknown,
  outcome: TaskResultOutcome,
  now = Date.now(),
  dedupeMs = 30_000,
) {
  const key = String(id || '').trim();
  if (!key) return false;
  const previous = announced.get(key);
  if (previous && previous.outcome === outcome && now - previous.at < dedupeMs) return false;
  announced.set(key, { outcome, at: now });
  for (const [oldKey, value] of announced) {
    if (now - value.at >= dedupeMs) announced.delete(oldKey);
  }
  return true;
}

/** Compare result projections per source while sharing duplicate suppression on this surface. */
export function createTaskResultObserver(announce: (source: string, id: string, outcome: TaskResultOutcome) => void) {
  const snapshots = new Map<string, Map<string, TaskResultOutcome>>();
  const announced = new Map<string, AnnouncedTaskResult>();
  return (source: string, records: readonly TaskResultRecord[], initial?: readonly TaskResultRecord[]) => {
    const previous = snapshots.get(source) ?? (initial && taskResultOutcomes(initial));
    const current = taskResultOutcomes(records);
    snapshots.set(source, current);
    if (!previous) return;
    for (const { id, outcome } of changedTaskResultOutcomes(previous, current)) {
      if (shouldAnnounceTaskResult(announced, id, outcome)) announce(source, id, outcome);
    }
  };
}
