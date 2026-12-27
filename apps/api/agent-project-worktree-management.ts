import type {
  AgentProjectWorktreeDiffResult,
  AgentProjectWorktreeListResult,
  AgentProjectWorktreeManagementPort,
} from '@/packages/contracts/project-worktree';

export async function listAgentProjectWorktrees(input: {
  directory: string;
  port: AgentProjectWorktreeManagementPort;
  signal?: AbortSignal;
}): Promise<AgentProjectWorktreeListResult> {
  const directory = input.directory.trim();
  if (!directory) {
    return { ok: false, worktrees: [], truncated: false, errorCode: 'PROJECT_PATH_REQUIRED', message: '请先选择一个授权项目。' };
  }
  return input.port.list({ directory, signal: input.signal });
}

export async function readAgentProjectWorktreeDiff(input: {
  directory: string;
  worktreeKey: string;
  port: AgentProjectWorktreeManagementPort;
  signal?: AbortSignal;
}): Promise<AgentProjectWorktreeDiffResult> {
  const directory = input.directory.trim();
  if (!directory) {
    return { ok: false, worktreeKey: '', changedCount: 0, untrackedCount: 0, diff: '', truncated: false,
      errorCode: 'PROJECT_PATH_REQUIRED', message: '请先选择一个授权项目。' };
  }
  return input.port.readDiff({ directory, worktreeKey: input.worktreeKey, signal: input.signal });
}
