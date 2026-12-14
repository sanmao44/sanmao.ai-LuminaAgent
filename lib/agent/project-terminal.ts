import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { runProjectTerminalCommandInSandbox, type ProjectTerminalSandboxRunner } from './project-terminal-sandbox';
import { PROJECT_OBSERVATION_COMMAND } from './project-observation-command';
import { commandStepPreview } from './command-step-preview';
import { validateAuthorizedDirectory } from './project-typecheck';
import { listFilesystemRoots } from '@/lib/mcp/filesystem-roots';
import { isValidAgentProjectTerminalCommand, PROJECT_NPM_DEPENDENCY_RESTORE_COMMAND, type AgentProjectTerminalPort } from '@/packages/contracts/project-terminal';

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 300_000;

type TerminalDependencies = { listAuthorizedRoots?: () => readonly string[]; runSandboxedCommand?: ProjectTerminalSandboxRunner };

const NPM_REGISTRY = 'registry.npmjs.org';
const MAX_NPM_LOCKFILE_BYTES = 20 * 1024 * 1024;

export function projectNpmRestoreCommand(platform: NodeJS.Platform = process.platform) {
  return platform === 'win32' ? PROJECT_NPM_DEPENDENCY_RESTORE_COMMAND.windows : PROJECT_NPM_DEPENDENCY_RESTORE_COMMAND.posix;
}

function insideProject(file: string, directory: string) {
  const relative = path.relative(directory, file);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function regularProjectFile(directory: string, name: string) {
  const file = path.join(directory, name);
  const metadata = lstatSync(file);
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > MAX_NPM_LOCKFILE_BYTES) return undefined;
  const canonical = realpathSync.native(file);
  return insideProject(canonical, directory) ? file : undefined;
}

function lockedNpmDependenciesArePublic(directory: string) {
  try {
    const manifest = regularProjectFile(directory, 'package.json');
    const lockfile = regularProjectFile(directory, 'package-lock.json');
    if (!manifest || !lockfile) return false;

    const npmrc = path.join(directory, '.npmrc');
    try {
      const config = lstatSync(npmrc);
      if (!config.isFile() || config.isSymbolicLink() || config.size > 64 * 1024) return false;
      const entries = readFileSync(npmrc, 'utf8').split(/\r?\n/u)
        .map((line) => line.replace(/\s*[#;].*$/u, '').trim())
        .filter((line) => line && !line.startsWith('['));
      if (entries.some((line) => {
        const key = line.split('=', 1)[0].trim().toLowerCase();
        return key.includes('_auth') || key.includes('username') || key.includes('password')
          || key === 'proxy' || key === 'https-proxy' || key === 'cert' || key === 'key' || key === 'cafile';
      })) return false;
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) return false;
    }

    const lock = JSON.parse(readFileSync(lockfile, 'utf8')) as unknown;
    let registryPackageCount = 0;
    const inspect = (value: unknown): boolean => {
      if (!value || typeof value !== 'object') return true;
      if (Array.isArray(value)) return value.every(inspect);
      for (const [key, nested] of Object.entries(value)) {
        if (key === 'resolved') {
          if (typeof nested !== 'string') return false;
          let resolved: URL;
          try { resolved = new URL(nested); } catch { return false; }
          if (resolved.protocol !== 'https:' || resolved.hostname !== NPM_REGISTRY || resolved.username
            || resolved.password || resolved.port || resolved.search || resolved.hash) return false;
          registryPackageCount += 1;
        } else if (!inspect(nested)) return false;
      }
      return true;
    };
    return inspect(lock) && registryPackageCount > 0;
  } catch {
    return false;
  }
}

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
      const npmRegistryRestore = command === projectNpmRestoreCommand() && lockedNpmDependenciesArePublic(checked.directory);
      const report = (step: Parameters<typeof commandStepPreview>[0]) => runOptions.receipt?.onStep(commandStepPreview(step, true));
      const step = await runSandboxedCommand({ command, directory: checked.directory, ...(npmRegistryRestore ? { networkProfile: 'npm-registry' as const } : {}) }, {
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
