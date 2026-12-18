import { runProjectTerminalCommandInSandbox, type ProjectTerminalSandboxRunner } from './project-terminal-sandbox';
import { PROJECT_OBSERVATION_COMMAND } from './project-observation-command';
import { commandStepPreview } from './command-step-preview';
import { validateAuthorizedDirectory } from './project-typecheck';
import { listFilesystemRoots } from '@/lib/mcp/filesystem-roots';
import { isValidAgentProjectTerminalCommand, type AgentProjectTerminalPort } from '@/packages/contracts/project-terminal';

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 300_000;

type TerminalDependencies = { listAuthorizedRoots?: () => readonly string[]; runSandboxedCommand?: ProjectTerminalSandboxRunner };

export function createProjectTerminalPort(dependencies: TerminalDependencies = {}): AgentProjectTerminalPort {
  const getAuthorizedRoots = dependencies.listAuthorizedRoots || (() => listFilesystemRoots());
  const runSandboxedCommand = dependencies.runSandboxedCommand || runProjectTerminalCommandInSandbox;
  return {
    observationCommand: PROJECT_OBSERVATION_COMMAND,
    listAuthorizedRoots: getAuthorizedRoots,
    validateDirectory: (directory, roots) => validateAuthorizedDirectory(directory, roots),
    run: async (input, runOptions = {}) => {
      const command = typeof input.command === 'string' ? input.command.trim() : '';
      if (!isValidAgentProjectTerminalCommand(command)) {
        return { command, directory: input.directory, exitCode: null, stdout: '', stderr: '', durationMs: 0, timedOut: false, cancelled: false, outputTruncated: false, error: '命令为空、超长、格式无效或包含疑似明文凭据；没有启动进程。' };
      }
      const checked = validateAuthorizedDirectory(input.directory, getAuthorizedRoots());
      if (!checked.ok || checked.directory !== input.directory) {
        return { command, directory: input.directory, exitCode: null, stdout: '', stderr: '', durationMs: 0, timedOut: false, cancelled: false, outputTruncated: false, error: checked.ok ? '项目目录在等待确认期间发生变化；命令没有启动。' : checked.reason };
      }
      const timeoutMs = Math.max(1_000, Math.min(runOptions.timeoutMs || DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS));
      const report = (step: Parameters<typeof commandStepPreview>[0]) => runOptions.receipt?.onStep(commandStepPreview(step, true));
      const step = await runSandboxedCommand({ command, directory: checked.directory }, {
        id: runOptions.receipt?.id || 'project-terminal', label: '沙箱终端命令', signal: runOptions.signal, timeoutMs, readOnly: runOptions.readOnly || command === PROJECT_OBSERVATION_COMMAND,
        ...(runOptions.receipt ? { onProgress: report } : {}),
      });
      const error = step.error || (step.state === 'timed_out' ? '命令超时并已由操作系统沙箱终止。'
        : step.state === 'cancelled' ? '命令已取消。'
          : step.state === 'unknown' ? '沙箱进程结束状态无法确认；请展开执行步骤核对。'
            : step.state === 'failed' ? step.exitCode === null ? '安全沙箱没有返回有效退出状态。' : '命令以退出码 ' + step.exitCode + ' 结束。'
              : undefined);
      if (runOptions.receipt) report({ ...step, error });
      return {
        command, directory: checked.directory, exitCode: step.exitCode, stdout: step.stdout, stderr: step.stderr,
        durationMs: step.durationMs, timedOut: step.state === 'timed_out', cancelled: step.state === 'cancelled',
        outputTruncated: step.outputTruncated, ...(error ? { error } : {}),
      };
    },
  };
}

export const projectTerminalPort = createProjectTerminalPort();
