import type { AgentCommandStep } from './local-command';

export const AGENT_PROJECT_WORKTREE_TOOL_NAME = 'project_worktree';

export type AgentProjectWorktreeAction = 'create' | 'inspect' | 'apply';

export type AgentProjectWorktreeResult = {
  ok: boolean;
  action: AgentProjectWorktreeAction;
  message: string;
  errorCode?: string;
  exitCode?: number | null;
  worktreePath?: string;
  branch?: string;
  reused?: boolean;
  status?: string;
  diffStat?: string;
  applied?: boolean;
  alreadyApplied?: boolean;
  patchPath?: string;
};

export type AgentProjectWorktreePort = {
  execute(input: {
    action: AgentProjectWorktreeAction;
    runId: string;
    directory: string;
    stepId: string;
    signal?: AbortSignal;
    onStep?: (step: AgentCommandStep) => void;
  }): Promise<AgentProjectWorktreeResult>;
};
