import type { AgentPlanStepKind } from './agent-plan';

export const AGENT_PLAN_UPDATE_TOOL_NAME = 'agent_plan_update';
export const AGENT_PLAN_UPDATE_MAX_STEPS = 16;
export const AGENT_PLAN_UPDATE_MAX_REMAINING_STEPS = AGENT_PLAN_UPDATE_MAX_STEPS - 1;

export type AgentPlanUpdateStep = {
  id: string;
  kind: Exclude<AgentPlanStepKind, 'interpret'>;
  label: string;
  purpose: string;
  expectedOutputs: string[];
  dependsOn: string[];
};

export type AgentPlanUpdateRequest = {
  reason: string;
  steps: AgentPlanUpdateStep[];
};

export type AgentPlanUpdateResult =
  | { ok: true; revision: number; steps: AgentPlanUpdateStep[] }
  | { ok: false; error: string };

export type AgentPlanUpdatePort = {
  updatePlan(request: AgentPlanUpdateRequest): AgentPlanUpdateResult;
};

const allowedKinds: readonly AgentPlanUpdateStep['kind'][] = [
  'inspect', 'generate', 'review', 'repair', 'export', 'answer', 'clarify', 'execute',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function boundedString(value: unknown, limit: number) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

/** Parse only the model-facing proposal fields; execution state never comes from model input. */
export function parseAgentPlanUpdateRequest(value: unknown): AgentPlanUpdateRequest | null {
  if (!isRecord(value) || Object.keys(value).some((key) => key !== 'reason' && key !== 'steps')) return null;
  const reason = boundedString(value.reason, 500);
  if (!reason || !Array.isArray(value.steps) || value.steps.length < 1
    || value.steps.length > AGENT_PLAN_UPDATE_MAX_REMAINING_STEPS) return null;
  const steps: AgentPlanUpdateStep[] = [];
  for (const raw of value.steps) {
    if (!isRecord(raw) || Object.keys(raw).some((key) => !['id', 'kind', 'label', 'purpose', 'expectedOutputs', 'dependsOn'].includes(key))) return null;
    const id = boundedString(raw.id, 80);
    const kind = raw.kind;
    const label = boundedString(raw.label, 160);
    const purpose = boundedString(raw.purpose, 500);
    if (!/^[A-Za-z0-9_-]{1,80}$/u.test(id) || !allowedKinds.includes(kind as AgentPlanUpdateStep['kind'])
      || !label || !purpose || !Array.isArray(raw.expectedOutputs) || raw.expectedOutputs.length < 1
      || raw.expectedOutputs.length > 6 || !Array.isArray(raw.dependsOn) || raw.dependsOn.length > AGENT_PLAN_UPDATE_MAX_STEPS) return null;
    const expectedOutputs = raw.expectedOutputs.map((item) => boundedString(item, 180));
    const dependsOn = raw.dependsOn.map((item) => boundedString(item, 80));
    if (expectedOutputs.some((item) => !item) || dependsOn.some((item) => !/^[A-Za-z0-9_-]{1,80}$/u.test(item))) return null;
    steps.push({ id, kind: kind as AgentPlanUpdateStep['kind'], label, purpose, expectedOutputs, dependsOn });
  }
  return { reason, steps };
}