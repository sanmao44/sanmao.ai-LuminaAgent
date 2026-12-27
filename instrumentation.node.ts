import { recoverInterruptedStorageRestore } from './lib/backup-restore-transaction';
import { resolveLocalDataDir } from './lib/data-paths';

export async function register() {
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  await recoverInterruptedStorageRestore(resolveLocalDataDir());
  const { startAgentAssistantRunReconciler } = await import('./apps/api/agent-assistant-run-reconciler');
  startAgentAssistantRunReconciler();
  const { reconcileAgentSchedules } = await import('./apps/api/agent-schedule-composition');
  const { startAgentScheduleReconciler } = await import('./apps/worker/agent-schedule-reconciler');
  startAgentScheduleReconciler(reconcileAgentSchedules);
  // Worker imports may open the authoritative database; do not load them before recovery.
  const { startTaskReconciler } = await import('./apps/worker/task-reconciler');
  startTaskReconciler();
}
