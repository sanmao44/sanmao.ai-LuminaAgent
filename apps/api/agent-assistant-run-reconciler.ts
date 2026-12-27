import { RuntimeDrainingError, withRuntimeRequest } from '@/lib/runtime-operation';
import { runComposedAgentApplication } from './agent-entrypoint';
import {
  reconcileInterruptedAgentAssistantRuns,
  type AgentAssistantRunJobReader,
  type AgentAssistantRunInvoker,
  type AgentAssistantRunReconciliationResult,
  type AgentAssistantRunProjectRetester,
} from './agent-assistant-runs';

const RECONCILE_INTERVAL_MS = 15_000;

export type AgentAssistantRunReconcilerDependencies = {
  reconcile: () => Promise<AgentAssistantRunReconciliationResult>;
};

/** A bounded, single-flight scheduler for restart recovery. */
export function createAgentAssistantRunReconciler(
  dependencies: AgentAssistantRunReconcilerDependencies,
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
      runCycle();
    }, intervalMs);
    timer.unref?.();
  };

  const reconcile = () => withRuntimeRequest('agent-assistant-run-reconciler', dependencies.reconcile);
  const runCycle = () => {
    if (inFlight) return inFlight;
    inFlight = reconcile()
      .then((result) => {
        if (result.resumed > 0) {
          console.info('[agent-assistant-run-reconciler] resumed safe interrupted Agent work', result.resumed);
        }
        if (result.failed > 0) {
          console.error('[agent-assistant-run-reconciler] recovery scan had errors', result.failed);
        }
      })
      .catch((error) => {
        if (!(error instanceof RuntimeDrainingError)) {
          console.error('[agent-assistant-run-reconciler] cycle failed', error instanceof Error ? error.name : 'UnknownError');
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
  __SANMAO_AGENT_ASSISTANT_RUN_RECONCILER__?: ReturnType<typeof createAgentAssistantRunReconciler>;
};

const readOriginalMcpJob: AgentAssistantRunJobReader = async (proof, execution) => {
  const { runComposedMcpJobReadback } = await import('./agent-composition');
  return runComposedMcpJobReadback(proof, execution);
};

const resumeSafeRequest: AgentAssistantRunInvoker = (input, execution) =>
  runComposedAgentApplication({ ...input, signal: execution.signal, execution });

const retestProject: AgentAssistantRunProjectRetester = async (proof, execution) => {
  const { runComposedProjectRetest } = await import('./agent-composition');
  return runComposedProjectRetest(proof, execution);
};

export function startAgentAssistantRunReconciler() {
  if (processState.__SANMAO_AGENT_ASSISTANT_RUN_RECONCILER__) return;
  const reconciler = createAgentAssistantRunReconciler({
    reconcile: () => reconcileInterruptedAgentAssistantRuns(readOriginalMcpJob, resumeSafeRequest, retestProject),
  });
  processState.__SANMAO_AGENT_ASSISTANT_RUN_RECONCILER__ = reconciler;
  reconciler.start();
}
