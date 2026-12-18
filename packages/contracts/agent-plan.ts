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

/** Display-only plan projection. It excludes budgets, tool names, raw failures, and authorization data. */
export type AgentExecutionPlanSummary = {
  revision: number;
  status: AgentExecutionPlan['status'];
  objective: string;
  acceptanceCriteria: string[];
  steps: Pick<AgentPlanStep, 'id' | 'kind' | 'label' | 'purpose' | 'status'>[];
  currentStepId?: string;
  replannedFromRevision?: number;
  replanReason?: string;
};

const planStatuses: readonly AgentExecutionPlan['status'][] = ['ready', 'running', 'completed', 'blocked', 'needs_review'];
const planStepKinds: readonly AgentPlanStepKind[] = ['interpret', 'inspect', 'generate', 'review', 'repair', 'export', 'answer', 'clarify', 'execute'];
const planStepStatuses: readonly AgentPlanStepStatus[] = ['pending', 'running', 'completed', 'failed', 'blocked', 'skipped'];

/** Keep routine one-action turns out of the model context and the user interface. */
export function shouldPresentAgentExecutionPlan(plan: {
  steps: readonly Pick<AgentPlanStep, 'kind'>[];
  acceptanceCriteria: readonly string[];
  mode?: AgentExecutionPlan['mode'];
  deliverable?: AgentExecutionPlan['deliverable'];
}) {
  if (plan.mode === 'ask' || plan.mode === 'discuss' || plan.mode === 'unknown' || plan.deliverable === 'CLARIFY') return false;
  const actionKinds: readonly AgentPlanStepKind[] = ['inspect', 'generate', 'review', 'repair', 'export', 'execute'];
  const workSteps = plan.steps.filter(({ kind }) => actionKinds.includes(kind));
  if (!workSteps.length) return false;
  return plan.acceptanceCriteria.length > 0
    || workSteps.length >= 3
    || workSteps.some(({ kind }) => ['generate', 'review', 'repair', 'export'].includes(kind));
}

function displayPlanText(value: unknown, limit: number) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/[A-Za-z]:\\[^\s"'`]+/gu, '[local path]')
    .replace(/(?:^|\s)(?:\\\\|\/(?:Users|home|tmp|var|workspace|work|project|projects)\/)[^\s"'`]*/giu, (match) => match.replace(/[^\s]+$/u, '[local path]'))
    .trim()
    .slice(0, limit)
    .trim();
}

function displayPlanList(value: unknown, limit: number, itemLimit: number) {
  if (!Array.isArray(value)) return [];
  // Keep the first 12 criterion positions stable for the verification evidence join.
  return value.slice(0, limit).map((raw) => displayPlanText(raw, itemLimit));
}

/** Rebuild the bounded user-visible part of a persisted plan before it crosses the API/UI boundary. */
export function readAgentExecutionPlanSummary(value: unknown): AgentExecutionPlanSummary | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const source = value as Record<string, unknown>;
  const revision = source.revision;
  if (!Number.isSafeInteger(revision) || (revision as number) < 1 || !planStatuses.includes(source.status as AgentExecutionPlan['status'])) return;
  const objective = displayPlanText(source.objective, 4000);
  if (!objective || !Array.isArray(source.steps)) return;
  const acceptanceCriteria = displayPlanList(source.acceptanceCriteria, 12, 600);
  if (acceptanceCriteria.some((criterion) => !criterion)) return;
  const steps: AgentExecutionPlanSummary['steps'] = [];
  const seenIds = new Set<string>();
  for (const raw of source.steps) {
    if (steps.length >= 16 || !raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const step = raw as Record<string, unknown>;
    const id = displayPlanText(step.id, 100);
    const label = displayPlanText(step.label, 200);
    const purpose = displayPlanText(step.purpose, 600);
    if (!id || seenIds.has(id) || !label || !purpose
      || !planStepKinds.includes(step.kind as AgentPlanStepKind)
      || !planStepStatuses.includes(step.status as AgentPlanStepStatus)) continue;
    seenIds.add(id);
    steps.push({ id, kind: step.kind as AgentPlanStepKind, label, purpose, status: step.status as AgentPlanStepStatus });
  }
  if (!steps.length) return;
  if (!shouldPresentAgentExecutionPlan({ steps, acceptanceCriteria, mode: source.mode as AgentExecutionPlan['mode'], deliverable: source.deliverable as AgentExecutionPlan['deliverable'] })) return;
  const currentStepId = displayPlanText(source.currentStepId, 100);
  const replannedFromRevision = source.replannedFromRevision;
  const hasPreviousRevision = Number.isSafeInteger(replannedFromRevision)
    && (replannedFromRevision as number) > 0
    && (replannedFromRevision as number) < (revision as number);
  const replanReason = hasPreviousRevision ? displayPlanText(source.replanReason, 500) : '';
  return {
    revision: revision as number,
    status: source.status as AgentExecutionPlan['status'],
    objective,
    acceptanceCriteria,
    steps,
    ...(currentStepId && seenIds.has(currentStepId) ? { currentStepId } : {}),
    ...(hasPreviousRevision
      ? { replannedFromRevision: replannedFromRevision as number } : {}),
    ...(replanReason ? { replanReason } : {}),
  };
}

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

export type AgentCriterionEvidenceStatus = 'passed' | 'pending' | 'unlinked';
export type AgentCriterionEvidence = {
  criterionIndex: number;
  status: AgentCriterionEvidenceStatus;
  checks: AgentVerificationCheck[];
};

/** Display-only checkpoint projection. Never use this to authorize a tool or satisfy a new check. */
export type AgentVerificationSummary = {
  /** The saved evidence must match the plan revision before it can annotate individual criteria. */
  planRevision?: number;
  passed: AgentVerificationCheck[];
  pending: AgentVerificationCheck[];
  /** Independent checks, including multiple scripts within one category. No command text. */
  checks?: { passed: number; total: number };
  verifiedReadbacks: number;
  pendingReadbacks: number;
  pendingRetests: number;
  unconfirmed: boolean;
  /** Indexes join the persisted plan; criterion text and raw command evidence stay elsewhere. */
  criteriaEvidence?: AgentCriterionEvidence[];
};

/** Rebuild only the public fields on both sides of the persistence boundary. */
export function readAgentVerificationSummary(value: unknown): AgentVerificationSummary | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const source = value as Record<string, unknown>;
  const { passed, pending, verifiedReadbacks, pendingReadbacks, pendingRetests, unconfirmed } = source;
  const validCount = (count: unknown): count is number => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0;
  if (!Array.isArray(passed) || !Array.isArray(pending) || passed.length + pending.length > verificationChecks.length
    || !validCount(verifiedReadbacks) || !validCount(pendingReadbacks) || !validCount(pendingRetests) || typeof unconfirmed !== 'boolean') return;
  const planRevision = source.planRevision;
  if (planRevision !== undefined && (!Number.isSafeInteger(planRevision) || (planRevision as number) < 1)) return;
  const categories = [...passed, ...pending];
  if (new Set(categories).size !== categories.length || categories.some((check) => !verificationChecks.includes(check))) return;
  const rawCriteriaEvidence = source.criteriaEvidence;
  let criteriaEvidence: AgentCriterionEvidence[] | undefined;
  if (rawCriteriaEvidence !== undefined) {
    if (!Array.isArray(rawCriteriaEvidence) || rawCriteriaEvidence.length > 12) return;
    const seenCriteria = new Set<number>();
    criteriaEvidence = [];
    for (const raw of rawCriteriaEvidence) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
      const item = raw as Record<string, unknown>;
      const criterionIndex = item.criterionIndex;
      const status = item.status;
      const checks = item.checks;
      if (!Number.isSafeInteger(criterionIndex) || (criterionIndex as number) < 0 || (criterionIndex as number) >= 12
        || seenCriteria.has(criterionIndex as number)
        || !['passed', 'pending', 'unlinked'].includes(status as string)
        || !Array.isArray(checks) || checks.length > verificationChecks.length
        || checks.some((check) => !verificationChecks.includes(check as AgentVerificationCheck))
        || checks.some((check) => !categories.includes(check))
        || new Set(checks).size !== checks.length
        || (status === 'unlinked' ? checks.length !== 0 : checks.length === 0)) return;
      seenCriteria.add(criterionIndex as number);
      criteriaEvidence.push({ criterionIndex: criterionIndex as number, status: status as AgentCriterionEvidenceStatus,
        checks: [...checks] as AgentVerificationCheck[] });
    }
    if (criteriaEvidence.length && planRevision === undefined) return;
  }
  if (!categories.length && !verifiedReadbacks && !pendingReadbacks && !pendingRetests && !unconfirmed && !criteriaEvidence?.length) return;
  const counts = source.checks;
  const checks = counts && typeof counts === 'object' && 'passed' in counts && 'total' in counts
    && validCount(counts.passed) && validCount(counts.total) && counts.total >= categories.length && categories.length
    && counts.passed >= passed.length && counts.passed + pending.length <= counts.total
    && (pending.length > 0 || counts.passed === counts.total)
    ? { passed: counts.passed, total: counts.total } : undefined;
  return {
    ...(Number.isSafeInteger(planRevision) && (planRevision as number) > 0 ? { planRevision: planRevision as number } : {}),
    passed: [...passed], pending: [...pending], ...(checks ? { checks } : {}), verifiedReadbacks, pendingReadbacks, pendingRetests, unconfirmed,
    ...(criteriaEvidence?.length ? { criteriaEvidence } : {}),
  };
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
  plan: Pick<AgentExecutionPlan, 'objective' | 'acceptanceCriteria'> & Partial<Pick<AgentExecutionPlan, 'revision'>>;
  projectWork: boolean;
  terminalName: string;
  tools: readonly AgentVerificationTarget[];
  mediaServerId?: string;
};
