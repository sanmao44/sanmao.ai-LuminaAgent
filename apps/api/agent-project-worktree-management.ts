import type {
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
