import { runLocalCommand } from './local-command-process';
import { commandStepPreview } from './command-step-preview';
import { validateAuthorizedDirectory } from './project-typecheck';
import { projectProcessEnvironment } from './project-command';
import { listFilesystemRoots } from '@/lib/mcp/filesystem-roots';
import { isValidAgentProjectTerminalCommand, type AgentProjectTerminalPort } from '@/packages/contracts/project-terminal';

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 300_000;

type TerminalDependencies = { listAuthorizedRoots?: () => readonly string[] };

function shellInvocation(command: string) {
  if (process.platform === 'win32') {
    return { executable: 'powershell.exe', args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command] };
  }
  return { executable: '/bin/sh', args: ['-c', command] };
}

export function createProjectTerminalPort(options: TerminalDependencies = {}): AgentProjectTerminalPort {
  const getAuthorizedRoots = options.listAuthorizedRoots || (() => listFilesystemRoots());
  return {
    listAuthorizedRoots: getAuthorizedRoots,
    validateDirectory: (directory, roots) => validateAuthorizedDirectory(directory, roots),
    run: async (input, options = {}) => {
      const command = typeof input.command === 'string' ? input.command.trim() : '';
      if (!isValidAgentProjectTerminalCommand(command)) {
        return { command, directory: input.directory, exitCode: null, stdout: '', stderr: '', durationMs: 0, timedOut: false, cancelled: false, outputTruncated: false, error: '命令为空、超长、格式无效或包含疑似明文凭据；没有启动进程。' };
      }
      const checked = validateAuthorizedDirectory(input.directory, getAuthorizedRoots());
      if (!checked.ok || checked.directory !== input.directory) {
        return { command, directory: input.directory, exitCode: null, stdout: '', stderr: '', durationMs: 0, timedOut: false, cancelled: false, outputTruncated: false, error: checked.ok ? '项目目录在等待确认期间发生变化；命令没有启动。' : checked.reason };
      }
      const invocation = shellInvocation(command);
      const timeoutMs = Math.max(1_000, Math.min(options.timeoutMs || DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS));
      const report = (step: Parameters<typeof commandStepPreview>[0]) => options.receipt?.onStep(commandStepPreview(step));
      const step = await runLocalCommand({
        id: options.receipt?.id || 'project-terminal', label: '终端命令', directory: checked.directory,
        executable: invocation.executable, args: invocation.args, env: projectProcessEnvironment(),
        signal: options.signal, timeoutMs, ...(options.receipt ? { onProgress: report } : {}),
      });
      const error = step.state === 'timed_out' ? '命令超时并已请求终止。'
        : step.state === 'cancelled' ? '命令已取消。'
          : step.processError ? '无法启动命令行程序，请检查系统 Shell。'
            : step.state === 'failed' ? step.exitCode === null ? '命令未正常退出。' : '命令以退出码 ' + step.exitCode + ' 结束。'
              : undefined;
      if (options.receipt) report({ ...step, error });
      return {
        command, directory: checked.directory, exitCode: step.exitCode, stdout: step.stdout, stderr: step.stderr,
        durationMs: step.durationMs, timedOut: step.state === 'timed_out', cancelled: step.state === 'cancelled',
        outputTruncated: step.outputTruncated, ...(error ? { error } : {}),
      };
    },
  };
}

export const projectTerminalPort = createProjectTerminalPort();
