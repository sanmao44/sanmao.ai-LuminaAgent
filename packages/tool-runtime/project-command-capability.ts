import type { ChatMessage } from '../contracts/chat';
import { isAgentProjectCommandId, type AgentProjectCommandPort } from '../contracts/project-command';
import type { ToolRuntimeCall } from './runtime';

export type ProjectCommandCapabilityResult = {
  message: ChatMessage;
  result?: Record<string, unknown>;
};

const toolMessage = (callId: string | undefined, payload: unknown): ChatMessage => ({
  role: 'tool',
  tool_call_id: callId,
  content: JSON.stringify(payload),
});

export async function executeProjectCommandCapability(input: {
  call: ToolRuntimeCall;
  args: Record<string, unknown>;
  signal: AbortSignal;
  port?: AgentProjectCommandPort;
  instruction?: string;
  cwd?: string;
}): Promise<ProjectCommandCapabilityResult> {
  const commandId = typeof input.args.commandId === 'string' ? input.args.commandId : '';
  let directory = typeof input.args.directory === 'string' ? input.args.directory.trim() : '';
  if (!commandId || !isAgentProjectCommandId(commandId)) {
    const result = { ok: false, error: 'project_command 只允许固定脚本 test、lint、build 或 check。', errorCode: 'INVALID_COMMAND_ID' };
    return { message: toolMessage(input.call.id, result), result };
  }
  if (!input.port) {
    const result = { ok: false, error: '当前没有可用的受控项目命令能力。', errorCode: 'CAPABILITY_MISSING' };
    return { message: toolMessage(input.call.id, result), result };
  }
  if (!directory) {
    const selection = input.port.selectDirectory({
      instruction: input.instruction || '',
      cwd: input.cwd || process.cwd(),
      authorizedRoots: input.port.listAuthorizedRoots(),
    });
    if (!selection.ok) {
      const result = {
        ok: false,
        error: selection.reason,
        errorCode: /多个|无法确定/u.test(selection.reason) ? 'PROJECT_PATH_AMBIGUOUS' : 'PROJECT_PATH_REJECTED',
      } as const;
      return { message: toolMessage(input.call.id, result), result };
    }
    directory = selection.directory;
  }
  const execution = await input.port.run({ commandId, directory }, { signal: input.signal });
  const ok = execution.exitCode === 0 && !execution.error && !execution.cancelled && !execution.timedOut;
  const result = {
    ok,
    commandId: execution.commandId,
    directory: execution.directory,
    executable: execution.executable,
    args: execution.args,
    exitCode: execution.exitCode,
    // Only structured status reaches the model. Project scripts may print private data.
    outputOmitted: Boolean(execution.stdout || execution.stderr),
    durationMs: execution.durationMs,
    timedOut: execution.timedOut,
    cancelled: execution.cancelled,
    outputTruncated: execution.outputTruncated,
    ...(execution.error ? { error: execution.error } : {}),
    ...(execution.errorCode ? { errorCode: execution.errorCode } : {}),
  };
  return { message: toolMessage(input.call.id, result), result };
}
