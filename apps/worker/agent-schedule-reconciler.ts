import { RuntimeDrainingError, withRuntimeRequest } from '@/lib/runtime-operation';

const RECONCILE_INTERVAL_MS = 15_000;

export type AgentScheduleReconcilerDependencies = {
  reconcile: () => Promise<{ scanned: number; started: number; skipped: number; failed: number }>;
};

export function createAgentScheduleReconciler(
  dependencies: AgentScheduleReconcilerDependencies,
  options: { intervalMs?: number } = {},
) {
  const intervalMs = Math.max(1_000, Math.floor(options.intervalMs ?? RECONCILE_INTERVAL_MS));
  let started = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<void> | undefined;

  const schedule = () => {
    if (!started || timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      void runCycle();
    }, intervalMs);
    timer.unref?.();
  };

  const reconcile = () => withRuntimeRequest('agent-schedule-reconciler', dependencies.reconcile);
  const runCycle = () => {
    if (inFlight) return inFlight;
    inFlight = reconcile()
      .then((result) => {
        if (result.started > 0) console.info('[agent-schedule-reconciler] started scheduled Agent runs', result.started);
        if (result.skipped > 0) console.info('[agent-schedule-reconciler] skipped overlapping occurrences', result.skipped);
        if (result.failed > 0) console.error('[agent-schedule-reconciler] schedule scan had errors', result.failed);
      })
      .catch((error) => {
        if (!(error instanceof RuntimeDrainingError)) {
          console.error('[agent-schedule-reconciler] cycle failed', error instanceof Error ? error.name : 'UnknownError');
        }
      })
      .finally(() => {
        inFlight = undefined;
        schedule();
      });
    return inFlight;
  };

  return {
    start() {
      if (started) return;
      started = true;
      void runCycle();
    },
    stop() {
      started = false;
      if (timer) clearTimeout(timer);
      timer = undefined;
    },
    reconcileOnce() {
      return reconcile();
    },
  };
}

const processState = globalThis as typeof globalThis & {
  __SANMAO_AGENT_SCHEDULE_RECONCILER__?: ReturnType<typeof createAgentScheduleReconciler>;
};

export function startAgentScheduleReconciler(reconcile: AgentScheduleReconcilerDependencies['reconcile']) {
  if (processState.__SANMAO_AGENT_SCHEDULE_RECONCILER__) return;
  const reconciler = createAgentScheduleReconciler({ reconcile });
  processState.__SANMAO_AGENT_SCHEDULE_RECONCILER__ = reconciler;
  reconciler.start();
}
