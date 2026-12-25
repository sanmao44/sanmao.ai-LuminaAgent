import type { AgentCommandStep } from './local-command';
import type { AgentDelegationReceipt } from './agent-parallel-review';
import { isSensitiveAgentProjectWorkspacePath } from './project-terminal';

export const AGENT_EXECUTION_STEP_LIMIT = 128;
export const AGENT_EXECUTION_OUTPUT_CHARS = 16_000;
export const AGENT_FILE_OPERATION_DIFF_CHARS = 6_000;
export const AGENT_WORKSPACE_FILE_DIFF_CHARS = 2_400;
export const AGENT_WORKSPACE_TOTAL_DIFF_CHARS = 12_000;

const WORKSPACE_DIFF_PRIVATE_LINE = /(?:\bauthorization\b|\b(?:set-)?cookie\b|\bbearer\b|api[_ -]?key|(?:access|refresh|session)?[_ -]?token|password|passwd|secret|private[ _-]?key|credential|SANMAO_ADMIN|\.env\b|BEGIN .*PRIVATE KEY)/iu;
const WORKSPACE_DIFF_TOKEN = /\b(?:sk-[\w-]{12,}|gh[pousr]_[\w]{12,}|github_pat_[\w]{12,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})\b/u;

export function sanitizeAgentWorkspaceDiff(value: unknown, filePath: string): { diff: string; truncated: boolean; redacted: boolean } | null {
  if (typeof value !== 'string' || value.length > AGENT_WORKSPACE_FILE_DIFF_CHARS * 8
    || !filePath || filePath.length > 640 || filePath.startsWith('/') || /^[a-z]:/iu.test(filePath)
    || filePath.replace(/\\/gu, '/').split('/').some((part) => !part || part === '.' || part === '..')
    || /[\u0000-\u001f]/u.test(filePath) || isSensitiveAgentProjectWorkspacePath(filePath)) return null;
  const normalizedPath = filePath.replace(/\\/gu, '/');
  const lines = value.replace(/\r\n?/gu, '\n').split('\n');
  const body = lines.length >= 2 ? lines.slice(2) : lines;
  if (!body.some((line) => /^[+-]/u.test(line))) return null;
  let redacted = false;
  const safeBody = body.map((line) => {
    const marker = /^[+\- ]/u.test(line) ? line[0] : ' ';
    const content = /^[+\- ]/u.test(line) ? line.slice(1) : line;
    if (WORKSPACE_DIFF_PRIVATE_LINE.test(content) || WORKSPACE_DIFF_TOKEN.test(content)) {
      redacted = true;
      return `${marker}[敏感行已隐藏]`;
    }
    return `${marker}${content.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, '').slice(0, 500)}`;
  });
  const safe = [`--- a/${normalizedPath}`, `+++ b/${normalizedPath}`, ...safeBody].join('\n');
  const truncated = safe.length > AGENT_WORKSPACE_FILE_DIFF_CHARS;
  return { diff: safe.slice(0, AGENT_WORKSPACE_FILE_DIFF_CHARS), truncated, redacted };
}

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
  files: Array<{
    path: string;
    change: 'added' | 'modified' | 'deleted';
    diff?: string;
    diffTruncated?: boolean;
    diffRedacted?: boolean;
    diffUnavailable?: 'baseline_not_available' | 'text_not_captured' | 'diff_budget_exceeded';
  }>;
  filesTruncated?: boolean;
  diffsTruncated?: boolean;
  totalChanges: number;
};
export type AgentExecutionStep = AgentCommandStep | AgentToolStep | AgentImageStep | AgentDelegationStep | AgentWorkspaceChangeStep | AgentOmittedStep;
export type AgentExecutionStepListener = (step: AgentExecutionStep) => void;

export function isAgentCommandStep(step: AgentExecutionStep): step is AgentCommandStep {
  return step.kind === undefined || step.kind === 'file';
}
