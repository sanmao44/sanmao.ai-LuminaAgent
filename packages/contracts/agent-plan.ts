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
