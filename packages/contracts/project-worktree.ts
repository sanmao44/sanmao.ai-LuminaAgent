import type { AgentCommandStep } from './local-command';

export const AGENT_PROJECT_WORKTREE_TOOL_NAME = 'project_worktree';

export type AgentProjectWorktreeAction = 'create' | 'inspect' | 'apply' | 'cleanup';

export type AgentProjectWorktreeSummary = {
  key: string;
  worktreePath: string;
  branch: string;
  clean: boolean;
  changedCount: number;
};

export type AgentProjectWorktreeListResult = {
  ok: boolean;
  worktrees: AgentProjectWorktreeSummary[];
  truncated: boolean;
  errorCode?: string;
  message?: string;
};

export type AgentProjectWorktreeDiffResult = {
  ok: boolean;
  worktreeKey: string;
  changedCount: number;
  untrackedCount: number;
  diff: string;
  truncated: boolean;
  errorCode?: string;
  message?: string;
};
export type AgentProjectWorktreeManagementPort = {
  list(input: {
    directory: string;
    signal?: AbortSignal;
  }): Promise<AgentProjectWorktreeListResult>;
  readDiff(input: {
    directory: string;
    worktreeKey: string;
    signal?: AbortSignal;
  }): Promise<AgentProjectWorktreeDiffResult>;
};

export type AgentProjectWorktreeResult = {
  ok: boolean;
  action: AgentProjectWorktreeAction;
  message: string;
  errorCode?: string;
  exitCode?: number | null;
  worktreePath?: string;
  branch?: string;
  worktreeKey?: string;
  reused?: boolean;
  status?: string;
  diffStat?: string;
  applied?: boolean;
  alreadyApplied?: boolean;
  branchRetained?: boolean;
  patchPath?: string;
};

export type AgentProjectWorktreePort = {
  execute(input: {
    action: AgentProjectWorktreeAction;
    runId: string;
    directory: string;
    worktreeKey?: string;
    stepId: string;
    signal?: AbortSignal;
    onStep?: (step: AgentCommandStep) => void;
  }): Promise<AgentProjectWorktreeResult>;
};
