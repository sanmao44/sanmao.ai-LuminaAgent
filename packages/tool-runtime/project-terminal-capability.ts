import type { ChatMessage } from '../contracts/chat';
import {
  AGENT_PROJECT_TERMINAL_EXIT_NONZERO,
  isValidAgentProjectTerminalCommand,
  type AgentProjectTerminalJobsPort,
  type AgentProjectTerminalPort,
} from '../contracts/project-terminal';
import type { AgentCommandReceipt } from '../contracts/local-command';
import { readOnlyProjectObservation } from './project-observation';
import { projectTerminalDiagnostics } from './project-terminal-diagnostics';
import type { ToolRuntimeCall } from './runtime';

const toolMessage = (callId: string | undefined, payload: unknown): ChatMessage => ({
  role: 'tool',
  tool_call_id: callId,
  content: JSON.stringify(payload),
});

/** Execute one project command and expose only bounded, redacted diagnostics to the model. */
export async function executeProjectTerminalCapability(input: {
  call: ToolRuntimeCall;
  args: Record<string, unknown>;
  signal: AbortSignal;
  port?: AgentProjectTerminalPort;
  directory?: string;
  receipt?: AgentCommandReceipt;
  readOnly?: boolean;
  background?: boolean;
  owner?: string | null;
  jobs?: AgentProjectTerminalJobsPort;
}) {
  const command = typeof input.args.command === 'string' ? input.args.command.trim() : '';
  if (!isValidAgentProjectTerminalCommand(command)) {
    const result = { ok: false, error: '终端命令无效或包含疑似明文凭据；没有启动进程。', errorCode: 'INVALID_TERMINAL_COMMAND' };
    return { message: toolMessage(input.call.id, result), result };
  }
  if (!input.port || !input.directory) {
    const result = { ok: false, error: '没有可用的已授权项目沙箱；命令没有执行。', errorCode: 'PROJECT_PATH_REJECTED' };
    return { message: toolMessage(input.call.id, result), result };
  }
  const selection = input.port.validateDirectory(input.directory, input.port.listAuthorizedRoots());
  if (!selection.ok || selection.directory !== input.directory) {
    const result = { ok: false, error: '当前项目授权已失效；命令没有执行。', errorCode: 'PROJECT_PATH_REJECTED' };
    return { message: toolMessage(input.call.id, result), result };
  }

  if (input.background) {
    if (!input.owner || !input.jobs) {
      const result = { ok: false, error: '后台任务需要一个受管 AgentRun；命令没有启动。', errorCode: 'PROJECT_JOB_UNAVAILABLE' };
      return { message: toolMessage(input.call.id, result), result };
    }
    try {
      const job = await input.jobs.start({
        owner: input.owner,
        command,
        directory: input.directory,
        terminal: input.port,
        ...(input.readOnly || readOnlyProjectObservation(command, input.port.observationCommand) ? { readOnly: true } : {}),
        stopSignal: input.signal,
        ...(input.receipt ? { onStep: input.receipt.onStep } : {}),
      });
      const result = { ok: true, background: true, jobId: job.id, state: job.state, version: job.version,
        durable: job.durable === true,
        message: '后台任务已提交到当前项目沙箱。请使用 project_terminal_jobs 等待完成并读取真实退出结果。' };
      return { message: toolMessage(input.call.id, result), result };
    } catch {
      const result = { ok: false, error: '后台终端任务没有启动；请检查项目授权和任务上限。', errorCode: 'PROJECT_JOB_START_FAILED' };
      return { message: toolMessage(input.call.id, result), result };
    }
  }

  let execution;
  try {
    execution = await input.port.run({ command, directory: input.directory }, {
      signal: input.signal,
      receipt: input.receipt,
      ...(input.readOnly || readOnlyProjectObservation(command, input.port.observationCommand) ? { readOnly: true } : {}),
    });
    if (execution.command !== command || execution.directory !== input.directory) throw new Error('Mismatched terminal receipt');
  } catch {
    const result = { ok: false, error: '沙箱执行未返回可确认结果；未进行自动重试。', errorCode: 'PROJECT_TERMINAL_EXECUTION_UNCONFIRMED' };
    return { message: toolMessage(input.call.id, result), result };
  }

  const diagnostics = projectTerminalDiagnostics(execution, input.port.observationCommand);
  const confirmedNonzeroExit = execution.exitCode !== null && execution.exitCode !== 0
    && !execution.timedOut && !execution.cancelled;
  const ok = execution.exitCode === 0 && !execution.error && !execution.timedOut && !execution.cancelled;
  const result = {
    ok,
    ...diagnostics,
    ...(ok ? {} : {
      error: confirmedNonzeroExit ? '命令以明确的非零退出码结束。' : execution.timedOut
        ? '命令超时；不会按非零退出自动恢复。'
        : execution.cancelled ? '命令已取消；不会自动恢复。'
          : '沙箱未返回可确认的成功状态；不会自动恢复。',
      errorCode: confirmedNonzeroExit ? AGENT_PROJECT_TERMINAL_EXIT_NONZERO
        : execution.timedOut ? 'PROJECT_TERMINAL_TIMEOUT'
          : execution.cancelled ? 'PROJECT_TERMINAL_CANCELLED'
            : 'PROJECT_TERMINAL_EXECUTION_UNCONFIRMED',
    }),
  };
  return { message: toolMessage(input.call.id, result), result };
}
