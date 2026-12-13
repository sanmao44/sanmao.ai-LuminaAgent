import type { AgentDeliverable, AgentRequestMode, AgentRequestRoute } from './planning';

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
  return { passed: [...passed], pending: [...pending], verifiedReadbacks, pendingReadbacks, pendingRetests, unconfirmed };
}

export type AgentVerificationTarget = {
  name: string;
  serverId: string;
  operation: string;
  readOnly: boolean;
  filesystem: boolean;
  /** Local adapter with authoritative receipt evidence. */
  localReadback?: true;
};
/** Server-side evidence carried only between single-use terminal approvals. */
export type AgentTerminalReview = {
  plan: Pick<AgentExecutionPlan, 'objective' | 'acceptanceCriteria'>;
  receipts: { callId: string; command: string; exitCode: number; inspection: boolean }[];
  remainingCalls: number;
  remainingMs: number;
};

export type AgentVerificationScope = {
  plan: Pick<AgentExecutionPlan, 'objective' | 'acceptanceCriteria'>;
  projectWork: boolean;
  terminalName: string;
  tools: readonly AgentVerificationTarget[];
};
