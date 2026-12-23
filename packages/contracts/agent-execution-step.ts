import type { AgentCommandStep } from './local-command';
import type { AgentDelegationReceipt } from './agent-parallel-review';

export const AGENT_EXECUTION_STEP_LIMIT = 128;
export const AGENT_EXECUTION_OUTPUT_CHARS = 16_000;
export const AGENT_FILE_OPERATION_DIFF_CHARS = 6_000;

type StepIdentity = Pick<AgentCommandStep, 'id' | 'label' | 'state' | 'durationMs'>;

export type AgentToolStep = StepIdentity & {
  kind: 'tool';
  toolName: string;
  /** Execution surface only; never includes arguments or returned page content. */
  executor?: 'browser' | 'web_search' | 'mcp' | 'tool';
  service?: string;
  actionLabel?: string;
  resultSummary?: string;
  outcome?: 'approval' | 'denied' | 'stalled';
  filesystemWrite?: AgentFileOperationReceipt;
  filesystemReadReceipt?: AgentFilesystemReadReceipt;
};

export type AgentFileOperationName = 'write_file' | 'edit_file' | 'create_directory' | 'move_file';
export type AgentFileOperationPath = {
  role: 'target' | 'source' | 'destination';
  /** Path relative to an authorized writable directory; never an absolute path. */
  path: string;
  rootLabel: string;
};
export type AgentFileOperationReceipt = {
  operation: AgentFileOperationName;
  mode: 'mutation' | 'preview';
  status: 'succeeded' | 'failed';
  paths: AgentFileOperationPath[];
  verification: 'not_verified' | 'tool_reported_success' | 'readback_verified' | 'move_verified' | 'preview_only';
  diff?: string;
  diffTruncated?: boolean;
};

/** Safe read metadata only; never retain the file body or digest value. */
export type AgentFilesystemReadReceipt = {
  path: AgentFileOperationPath & { role: 'target' };
  status: 'succeeded';
  content_digest_recorded: boolean;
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
export type AgentWorkspaceChangeStep = StepIdentity & {
  kind: 'workspace';
  coverage: 'complete' | 'partial' | 'unavailable';
  reason?: 'partial_snapshot' | 'baseline_unavailable' | 'final_snapshot_unavailable';
  files: Array<{ path: string; change: 'added' | 'modified' | 'deleted' }>;
  filesTruncated?: boolean;
  totalChanges: number;
};
export type AgentExecutionStep = AgentCommandStep | AgentToolStep | AgentImageStep | AgentDelegationStep | AgentWorkspaceChangeStep | AgentOmittedStep;
export type AgentExecutionStepListener = (step: AgentExecutionStep) => void;

export function isAgentCommandStep(step: AgentExecutionStep): step is AgentCommandStep {
  return step.kind === undefined || step.kind === 'file';
}
