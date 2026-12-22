import { readAgentProjectWorkspaceSnapshot, type AgentProjectTerminalPort, type AgentProjectWorkspaceSnapshot } from '../contracts/project-terminal';
import { readAgentProjectWorktreeIdentity, type AgentProjectWorktreeApplyResult, type AgentProjectWorktreeIdentity, type AgentProjectWorktreeInfrastructurePort } from '../contracts/project-worktree';
import type { ChatMessage } from '../contracts/chat';
import type { ToolRuntimeCall } from './runtime';

function toolMessage(callId: string | undefined, payload: AgentProjectWorktreeApplyResult): ChatMessage {
  return { role: 'tool', tool_call_id: callId, content: JSON.stringify(payload) };
}

function failure(callId: string | undefined, error: string, errorCode: string) {
  const result: AgentProjectWorktreeApplyResult = { ok: false, error, errorCode };
  return { message: toolMessage(callId, result), result };
}

async function snapshotWorkspace(port: AgentProjectTerminalPort, directory: string): Promise<AgentProjectWorkspaceSnapshot | null> {
  if (!port.snapshotWorkspace) return null;
  try { return readAgentProjectWorkspaceSnapshot(await port.snapshotWorkspace(directory)); }
  catch { return null; }
}

/** Apply only the current AgentRun's reviewed worktree changes to its authorized project. */
export async function executeProjectWorktreeApplyCapability(input: {
  call: ToolRuntimeCall;
  signal: AbortSignal;
  port?: AgentProjectTerminalPort;
  directory?: string;
  runId?: string | null;
  worktree?: AgentProjectWorktreeInfrastructurePort;
  identity?: AgentProjectWorktreeIdentity;
  onStep?: import('../contracts/local-command').AgentCommandStepListener;
}) {
  const { call, port, directory, worktree } = input;
  const identity = readAgentProjectWorktreeIdentity(input.identity);
  const runId = typeof input.runId === 'string' ? input.runId.trim() : '';
  if (!port || !directory || !worktree || !identity || !runId || runId.length > 512) {
    return failure(call.id, '只能应用当前 AgentRun 已核验的 worktree；没有写入原项目。', 'PROJECT_WORKTREE_APPLY_UNAVAILABLE');
  }
  const roots = port.listAuthorizedRoots();
  const selected = port.validateDirectory(directory, roots);
  if (!selected.ok || selected.directory !== directory) {
    return failure(call.id, '当前项目授权已失效；没有写入。', 'PROJECT_PATH_REJECTED');
  }
  const reservation = worktree.reserve(runId, selected.directory);
  if (!reservation || identity.relativePath !== reservation.relativePath || identity.branch !== reservation.branch
    || !worktree.isWithin(selected.directory, reservation.targetDirectory)
    || !worktree.validateCreateTarget(selected.directory, reservation.relativePath)) {
    return failure(call.id, '保存的 worktree 不属于当前 AgentRun 或目标路径未通过复核；没有写入。', 'PROJECT_WORKTREE_IDENTITY_MISMATCH');
  }
  const target = port.validateDirectory(reservation.targetDirectory, roots);
  if (!target.ok || target.directory !== reservation.targetDirectory) {
    return failure(call.id, 'worktree 已离开当前项目授权范围；没有写入。', 'PROJECT_PATH_REJECTED');
  }
  let result: AgentProjectWorktreeApplyResult;
  try {
    result = await worktree.applyChanges({
      projectDirectory: selected.directory,
      worktreeDirectory: target.directory,
      identity,
      signal: input.signal,
      ...(input.onStep ? { onStep: input.onStep } : {}),
    });
  } catch (error) {
    if (input.signal.aborted) throw input.signal.reason || error;
    return failure(call.id, 'Git 差异应用过程未能确认；原项目状态需要复核，worktree 已保留。', 'PROJECT_WORKTREE_APPLY_FAILED');
  }
  return {
    message: toolMessage(call.id, result),
    result,
    ...(result.ok ? { workingDirectory: selected.directory, workspaceBaseline: await snapshotWorkspace(port, selected.directory) } : {}),
  };
}