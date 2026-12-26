import type { ChatMessage } from '../contracts/chat';
import type { AgentProjectWorktreeAction, AgentProjectWorktreePort } from '../contracts/project-worktree';
import type { AgentCommandStep } from '../contracts/local-command';
import type { ToolRuntimeCall } from './runtime';

const toolMessage = (callId: string | undefined, payload: unknown): ChatMessage => ({
  role: 'tool',
  tool_call_id: callId,
  content: JSON.stringify(payload),
});

const actions = new Set<AgentProjectWorktreeAction>(['create', 'inspect', 'apply', 'cleanup']);

export async function executeProjectWorktreeCapability(input: {
  call: ToolRuntimeCall;
  args: Record<string, unknown>;
  signal: AbortSignal;
  port?: AgentProjectWorktreePort;
  directory?: string;
  runId?: string | null;
  onStep?: (step: AgentCommandStep) => void;
}) {
  const action = input.args.action;
  if (typeof action !== 'string' || !actions.has(action as AgentProjectWorktreeAction)) {
    const result = { ok: false, errorCode: 'INVALID_WORKTREE_ACTION', message: 'worktree 操作无效；没有运行 Git 命令。' };
    return { message: toolMessage(input.call.id, result), result };
  }
  const worktreeKey = input.args.worktreeKey;
  if ((worktreeKey !== undefined && (typeof worktreeKey !== 'string' || !/^[a-f\d]{24}$/u.test(worktreeKey)))
    || (action === 'create' && worktreeKey !== undefined)
    || (action === 'cleanup' && worktreeKey === undefined)) {
    const result = { ok: false, action, errorCode: 'INVALID_WORKTREE_KEY', message: 'worktree 标识无效；没有运行 Git 命令。' };
    return { message: toolMessage(input.call.id, result), result };
  }
  if (!input.port || !input.directory || !input.runId) {
    const result = { ok: false, action, errorCode: 'PROJECT_WORKTREE_UNAVAILABLE', message: '当前请求没有可用的受管 AgentRun 项目 worktree；没有运行 Git 命令。' };
    return { message: toolMessage(input.call.id, result), result };
  }
  try {
    const result = await input.port.execute({
      action: action as AgentProjectWorktreeAction,
      runId: input.runId,
      directory: input.directory,
      ...(typeof worktreeKey === 'string' ? { worktreeKey } : {}),
      stepId: input.call.id || 'project-worktree',
      signal: input.signal,
      ...(input.onStep ? { onStep: input.onStep } : {}),
    });
    return { message: toolMessage(input.call.id, result), result };
  } catch {
    const result = { ok: false, action, errorCode: 'PROJECT_WORKTREE_UNCONFIRMED', message: 'Git worktree 操作没有返回可确认结果；隔离区会保留。请用 inspect 核对实际状态后继续。' };
    return { message: toolMessage(input.call.id, result), result };
  }
}
