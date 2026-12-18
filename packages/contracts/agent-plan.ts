import type { AgentDeliverable, AgentRequestMode, AgentRequestRoute } from './planning';
import type { ProjectTerminalObservation } from './project-terminal';

export type AgentPlanStepKind =
  | 'interpret'
  | 'inspect'
  | 'generate'
  | 'review'
  | 'repair'
  | 'export'
  | 'answer'
  | 'clarify'
  | 'execute';

export type AgentPlanStepStatus = 'pending' | 'running' | 'completed' | 'failed' | 'blocked' | 'skipped';

export type AgentPlanStep = {
  id: string;
  kind: AgentPlanStepKind;
  label: string;
  purpose: string;
  expectedOutputs: string[];
  dependsOn: string[];
  status: AgentPlanStepStatus;
  attempts: number;
  lastToolName?: string;
  lastFailure?: string;
};

export type AgentPlanBudget = {
  currency: 'USD';
  maxToolCalls: number;
  maxGenerations: number;
  maxCostUsd: number | null;
  estimatedToolCalls: number;
  estimatedGenerations: number;
  estimatedCostUsd: number | null;
  spentToolCalls: number;
  spentGenerations: number;
  spentCostUsd: number | null;
  costStatus: 'unknown' | 'estimated' | 'measured';
};

export type AgentExecutionPlan = {
  version: 1;
  revision: number;
  status: 'ready' | 'running' | 'completed' | 'blocked' | 'needs_review';
  objective: string;
  acceptanceCriteria: string[];
  route: AgentRequestRoute;
  deliverable: AgentDeliverable;
  mode: AgentRequestMode;
  steps: AgentPlanStep[];
  currentStepId?: string;
  budget: AgentPlanBudget;
  replanReason?: string;
  replannedFromRevision?: number;
};

export type AgentPlanToolEvent = {
  phase: 'started' | 'completed';
  toolName: string;
  ok?: boolean;
  failure?: string;
};

/** Evidence for one execution loop. Raw arguments and receipts never enter progress/history through this contract. */
const verificationGaps = ['retest', 'project_check', 'readback', 'unconfirmed', 'image_review', 'html_runtime', 'visual_review',
  'search_incomplete', 'tool_incomplete', 'desktop_incomplete', 'browser_incomplete', 'files_incomplete'] as const;
export type AgentVerificationGap = typeof verificationGaps[number];
export function isAgentVerificationGap(value: unknown): value is AgentVerificationGap {
  return verificationGaps.some(gap => gap === value);
}
const verificationChecks = ['test', 'build', 'typecheck', 'lint', 'verify'] as const;
export type AgentVerificationCheck = typeof verificationChecks[number];

/** Display-only checkpoint projection. Never use this to authorize a tool or satisfy a new check. */
export type AgentVerificationSummary = {
  passed: AgentVerificationCheck[];
  pending: AgentVerificationCheck[];
  /** Independent checks, including multiple scripts within one category. No command text. */
  checks?: { passed: number; total: number };
  verifiedReadbacks: number;
  pendingReadbacks: number;
  pendingRetests: number;
  unconfirmed: boolean;
};

/** Rebuild only the public fields on both sides of the persistence boundary. */
export function readAgentVerificationSummary(value: unknown): AgentVerificationSummary | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const { passed, pending, verifiedReadbacks, pendingReadbacks, pendingRetests, unconfirmed } = value as Record<string, unknown>;
  const validCount = (count: unknown): count is number => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0;
  if (!Array.isArray(passed) || !Array.isArray(pending) || passed.length + pending.length > verificationChecks.length
    || !validCount(verifiedReadbacks) || !validCount(pendingReadbacks) || !validCount(pendingRetests) || typeof unconfirmed !== 'boolean') return;
  const categories = [...passed, ...pending];
  if (new Set(categories).size !== categories.length || categories.some((check) => !verificationChecks.includes(check))) return;
  if (!categories.length && !verifiedReadbacks && !pendingReadbacks && !pendingRetests && !unconfirmed) return;
  const counts = (value as Record<string, unknown>).checks;
  const checks = counts && typeof counts === 'object' && 'passed' in counts && 'total' in counts
    && validCount(counts.passed) && validCount(counts.total) && counts.total >= categories.length && categories.length
    && counts.passed >= passed.length && counts.passed + pending.length <= counts.total
    && (pending.length > 0 || counts.passed === counts.total)
    ? { passed: counts.passed, total: counts.total } : undefined;
  return { passed: [...passed], pending: [...pending], ...(checks ? { checks } : {}), verifiedReadbacks, pendingReadbacks, pendingRetests, unconfirmed };
}

export type AgentVerificationTarget = {
  name: string;
  serverId: string;
  operation: string;
  readOnly: boolean;
  filesystem: boolean;
  /** Only for an offered remote read tool. Never persisted in verification summaries. */
  schema?: Record<string, unknown>;
  /** Local adapter with authoritative receipt evidence. */
  localReadback?: true;
};
/** Server-side evidence carried only between single-use terminal approvals. */
export type AgentTerminalReview = {
  /** Set by the application only for a complete, unattached, original list of checks. */
  directChecks?: true;
  plan: Pick<AgentExecutionPlan, 'objective' | 'acceptanceCriteria'>;
  receipts: { callId: string; command: string; exitCode: number; inspection: boolean; tests?: ProjectTerminalObservation['tests'] }[];
  remainingCalls: number;
  remainingMs: number;
};

export type AgentVerificationScope = {
  plan: Pick<AgentExecutionPlan, 'objective' | 'acceptanceCriteria'>;
  projectWork: boolean;
  terminalName: string;
  tools: readonly AgentVerificationTarget[];
  mediaServerId?: string;
};
