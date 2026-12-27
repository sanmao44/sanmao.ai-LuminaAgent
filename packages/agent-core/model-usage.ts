import type { AgentRunModelUsage } from '../contracts/agent';
import type { ModelProviderAttemptEvent } from '../contracts/model';

export type AgentRunModelUsageAggregate = Omit<AgentRunModelUsage, 'pendingProviderAttempts'>;
export type AgentRunModelUsageState = {
  usage?: AgentRunModelUsageAggregate;
  pendingAttemptIds: string[];
};

export const AGENT_RUN_MAX_PENDING_PROVIDER_ATTEMPTS = 256;

function attemptId(value: unknown) {
  return typeof value === 'string' && /^[A-Za-z0-9._:-]{1,200}$/u.test(value) ? value : null;
}

function counter(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function addCount(current: number, addition: number) {
  const next = current + addition;
  if (!Number.isSafeInteger(next)) throw new RangeError('AgentRun model usage counter exceeded the safe integer range');
  return next;
}

function addCost(current: number, addition: number) {
  const next = current + addition;
  if (!Number.isFinite(next)) throw new RangeError('AgentRun reported model cost exceeded the finite number range');
  return next;
}

function emptyUsage(): AgentRunModelUsageAggregate {
  return {
    providerAttempts: 0,
    inputTokens: 0,
    inputTokenReports: 0,
    outputTokens: 0,
    outputTokenReports: 0,
    totalTokens: 0,
    totalTokenReports: 0,
    providerReportedCostUsd: 0,
    reportedCostAttempts: 0,
  };
}

function readUsage(value: unknown): AgentRunModelUsageAggregate {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyUsage();
  const source = value as Record<string, unknown>;
  const cost = source.providerReportedCostUsd;
  return {
    providerAttempts: counter(source.providerAttempts),
    inputTokens: counter(source.inputTokens),
    inputTokenReports: counter(source.inputTokenReports),
    outputTokens: counter(source.outputTokens),
    outputTokenReports: counter(source.outputTokenReports),
    totalTokens: counter(source.totalTokens),
    totalTokenReports: counter(source.totalTokenReports),
    providerReportedCostUsd: typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? cost : 0,
    reportedCostAttempts: counter(source.reportedCostAttempts),
  };
}

/** Apply one provider attempt transition without double counting duplicate IDs. */
export function applyAgentRunModelUsage(
  state: AgentRunModelUsageState,
  event: ModelProviderAttemptEvent,
): AgentRunModelUsageState {
  const id = attemptId(event.attemptId);
  if (!id) throw new Error('Invalid AgentRun provider attempt id');
  const pendingAttemptIds = [...new Set(state.pendingAttemptIds.map(attemptId).filter((value): value is string => value !== null))];
  const current = readUsage(state.usage);
  if (event.phase === 'started') {
    if (pendingAttemptIds.includes(id)) return { usage: current, pendingAttemptIds };
    if (pendingAttemptIds.length >= AGENT_RUN_MAX_PENDING_PROVIDER_ATTEMPTS) {
      throw new Error('AgentRun has too many unresolved provider attempts');
    }
    return {
      usage: { ...current, providerAttempts: addCount(current.providerAttempts, 1) },
      pendingAttemptIds: [...pendingAttemptIds, id],
    };
  }
  if (!pendingAttemptIds.includes(id)) return { usage: current, pendingAttemptIds };
  const usage = { ...current };
  const reported = event.usage;
  if (reported && typeof reported.inputTokens === 'number' && Number.isSafeInteger(reported.inputTokens) && reported.inputTokens >= 0) {
    usage.inputTokens = addCount(usage.inputTokens, reported.inputTokens);
    usage.inputTokenReports = addCount(usage.inputTokenReports, 1);
  }
  if (reported && typeof reported.outputTokens === 'number' && Number.isSafeInteger(reported.outputTokens) && reported.outputTokens >= 0) {
    usage.outputTokens = addCount(usage.outputTokens, reported.outputTokens);
    usage.outputTokenReports = addCount(usage.outputTokenReports, 1);
  }
  if (reported && typeof reported.totalTokens === 'number' && Number.isSafeInteger(reported.totalTokens) && reported.totalTokens >= 0) {
    usage.totalTokens = addCount(usage.totalTokens, reported.totalTokens);
    usage.totalTokenReports = addCount(usage.totalTokenReports, 1);
  }
  if (reported && typeof reported.providerReportedCostUsd === 'number'
    && Number.isFinite(reported.providerReportedCostUsd) && reported.providerReportedCostUsd >= 0) {
    usage.providerReportedCostUsd = addCost(usage.providerReportedCostUsd, reported.providerReportedCostUsd);
    usage.reportedCostAttempts = addCount(usage.reportedCostAttempts, 1);
  }
  return { usage, pendingAttemptIds: pendingAttemptIds.filter((pendingId) => pendingId !== id) };
}