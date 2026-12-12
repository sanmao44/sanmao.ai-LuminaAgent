import type { AgentCommandStep } from './local-command';
import type { AgentDelegationReceipt } from './agent-parallel-review';

export const AGENT_EXECUTION_STEP_LIMIT = 128;
export const AGENT_EXECUTION_OUTPUT_CHARS = 16_000;

type StepIdentity = Pick<AgentCommandStep, 'id' | 'label' | 'state' | 'durationMs'>;

export type AgentToolStep = StepIdentity & {
  kind: 'tool';
  toolName: string;
  outcome?: 'approval' | 'denied' | 'stalled';
};

export type AgentImageStep = StepIdentity & {
  kind: 'image';
  toolName: string;
  imageCount: number;
  previewUrls: string[];
  modelInput: 'pending' | 'received' | 'unavailable';
};

export type AgentDelegationStep = StepIdentity & Pick<AgentDelegationReceipt, 'parentRunId' | 'modelId' | 'index' | 'totalTokens' | 'finding' | 'toolCalls'> & {
  kind: 'delegation';
  /** Optional to keep older persisted execution receipts readable. */
  task?: string;
  /** Optional because older persisted receipts did not track actual provider attempts. */
  modelCalls?: number;
};

export type AgentOmittedStep = StepIdentity & { kind: 'omitted'; count: number };
export type AgentExecutionStep = AgentCommandStep | AgentToolStep | AgentImageStep | AgentDelegationStep | AgentOmittedStep;
export type AgentExecutionStepListener = (step: AgentExecutionStep) => void;

export function isAgentCommandStep(step: AgentExecutionStep): step is AgentCommandStep {
  return step.kind === undefined || step.kind === 'file';
}
