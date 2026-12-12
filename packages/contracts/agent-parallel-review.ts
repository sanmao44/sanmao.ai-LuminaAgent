import type { AgentAssistantRunReasoningSnapshot } from './agent-reasoning';

export const AGENT_REVIEW_FOCUSES = ['requirements', 'alternatives', 'risks', 'quality'] as const;
export type AgentReviewFocus = typeof AGENT_REVIEW_FOCUSES[number];
export const AGENT_REVIEW_COUNT = 2;
export const AGENT_REVIEW_MAX_INPUT_BYTES = 4_096;
export const AGENT_REVIEW_MAX_OUTPUT_TOKENS = 768;
export const AGENT_REVIEW_MAX_FINDING_CHARS = 1_200;

export type AgentParallelReviewOptions = { parallelReview?: boolean };
export type AgentAssistantRunReviewSnapshot = AgentAssistantRunReasoningSnapshot & AgentParallelReviewOptions;
export type AgentParallelReviewResult = { parallelReviews?: AgentReviewReceipt[] };
export type AgentReviewReceipt = {
  runId: string;
  focus: AgentReviewFocus;
  modelId: string;
  status: 'completed' | 'failed' | 'timeout';
  totalTokens: number | null;
  finding?: string;
};

export function isAgentReviewFocus(value: unknown): value is AgentReviewFocus {
  return AGENT_REVIEW_FOCUSES.some((focus) => focus === value);
}

export function readAgentReviewReceipts(value: unknown): AgentReviewReceipt[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, AGENT_REVIEW_COUNT).flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const { runId, focus, modelId, status, totalTokens, finding } = item as Record<string, unknown>;
    if (typeof runId !== 'string' || !runId || !isAgentReviewFocus(focus) || typeof modelId !== 'string'
      || (status !== 'completed' && status !== 'failed' && status !== 'timeout')) return [];
    return [{
      runId: runId.slice(0, 100), focus, modelId: modelId.slice(0, 160), status,
      totalTokens: typeof totalTokens === 'number' && Number.isSafeInteger(totalTokens) && totalTokens >= 0 ? totalTokens : null,
      ...(status === 'completed' && typeof finding === 'string' ? { finding: finding.slice(0, AGENT_REVIEW_MAX_FINDING_CHARS) } : {}),
    }];
  });
}

export const AGENT_DELEGATION_TOOL = 'agent_delegate';
export const AGENT_DELEGATION_COUNT = 2;
export const AGENT_DELEGATION_TASK_MAX_CHARS = 360;

export type AgentDelegationReceipt = {
  runId: string;
  parentRunId: string;
  modelId: string;
  index: number;
  task: string;
  state: 'running' | 'succeeded' | 'failed' | 'timed_out' | 'cancelled';
  durationMs: number;
  totalTokens: number | null;
  modelCalls: number;
  toolCalls: number;
  finding?: string;
};
