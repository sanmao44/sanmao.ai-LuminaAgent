import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { runLocalCommand } from './local-command-process';
import { commandStepPreview } from './command-step-preview';
import { agentCommandTimeoutMs } from '@/packages/contracts/local-command';
import {
  isAgentProjectCommandId,
  type AgentProjectCommandId,
  type AgentProjectCommandPort,
  type AgentProjectCommandRequest,
  type AgentProjectCommandResult,
  type AgentProjectCommandSelection,
} from '@/packages/contracts/project-command';
import { listFilesystemRoots } from '@/lib/mcp/filesystem-roots';
import { validateAuthorizedDirectory, requestedProjectDirectory } from '@/lib/agent/project-typecheck';

const COMMAND_HINT = '请提供一个已授权项目目录的绝对路径，路径含空格时请加引号。';
const LOCKFILES: ReadonlyArray<readonly [string, string]> = [
  ['package-lock.json', 'npm'],
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lockb', 'bun'],
  ['bun.lock', 'bun'],
];

type CommandDependencies = { listAuthorizedRoots?: () => readonly string[] };

function inside(target: string, parent: string) {
  const relative = path.relative(parent, target);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

function packageJson(directory: string): { scripts: Record<string, unknown> } | { error: string } {
  const manifest = path.join(directory, 'package.json');
  try {
    const canonicalDirectory = realpathSync.native(directory);
    const canonical = realpathSync.native(manifest);
    if (!inside(canonical, canonicalDirectory) || !statSync(canonical).isFile()) return { error: '项目 package.json 必须是项目内的普通文件。' };
    const parsed = JSON.parse(readFileSync(canonical, 'utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { error: '项目 package.json 不是有效对象。' };
    const scripts = (parsed as Record<string, unknown>).scripts;
    return { scripts: scripts && typeof scripts === 'object' && !Array.isArray(scripts) ? scripts as Record<string, unknown> : {} };
  } catch {
    return { error: '项目目录中找不到有效的 package.json。' };
  }
}

function selectPackageManager(directory: string): { name: string; executable: string } | { error: string } {
  const matches = LOCKFILES.filter(([file]) => existsSync(path.join(directory, file)));
  if (matches.length !== 1) {
    return { error: matches.length === 0
      ? '项目目录没有可识别的包管理器锁文件（package-lock.json、pnpm-lock.yaml、yarn.lock 或 bun.lock）。'
      : '项目目录同时存在多个包管理器锁文件，已拒绝猜测执行器。' };
  }
  const name = matches[0][1];
  return { name, executable: process.platform === 'win32' ? name + '.cmd' : name };
}

function commandResult(input: AgentProjectCommandRequest, executable = '', args: readonly string[] = [], fields: Partial<AgentProjectCommandResult> = {}): AgentProjectCommandResult {
  return {
    commandId: input.commandId,
    directory: input.directory,
    executable,
    args,
    exitCode: null,
    stdout: '',
    stderr: '',
    durationMs: 0,
    timedOut: false,
    cancelled: false,
    outputTruncated: false,
    ...fields,
  };
}

type ProcessInvocation = {
  displayExecutable: string;
  displayArgs: readonly string[];
  spawnExecutable: string;
  spawnArgs: readonly string[];
};

function processInvocation(executable: string, args: readonly string[]): ProcessInvocation {
  if (process.platform !== 'win32') {
    return { displayExecutable: executable, displayArgs: args, spawnExecutable: executable, spawnArgs: args };
  }

  // Windows .cmd shims cannot be launched with shell:false. The command text
  // is assembled only from fixed package-manager and command-id values; no
  // user-supplied arguments, environment, pipes or redirects enter this path.
  return {
    displayExecutable: executable,
    displayArgs: args,
    spawnExecutable: process.env.ComSpec || 'cmd.exe',
    spawnArgs: ['/d', '/s', '/c', [executable, ...args].join(' ')],
  };
}

function processErrorCode(code: string | undefined) {
  if (code === 'ENOENT') return 'PROCESS_NOT_FOUND' as const;
  if (code === 'EACCES' || code === 'EPERM') return 'PROCESS_ACCESS_DENIED' as const;
  return 'PROCESS_START_FAILED' as const;
}

/** Do not give project scripts the app's provider credentials or deployment environment. */
export function projectProcessEnvironment(): NodeJS.ProcessEnv {
  const keys = ['PATH', 'PATHEXT', 'ComSpec', 'SystemRoot', 'WINDIR', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
    'HOME', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME'];
  return { NODE_ENV: process.env.NODE_ENV, ...Object.fromEntries(keys.flatMap((key) => process.env[key] === undefined ? [] : [[key, process.env[key]]])) };
}

async function runProcess(
  input: AgentProjectCommandRequest,
  invocation: ProcessInvocation,
  options: NonNullable<Parameters<AgentProjectCommandPort['run']>[1]>,
  timeoutMs: number,
): Promise<AgentProjectCommandResult> {
  const step = await runLocalCommand({
    id: options.receipt?.id || input.commandId,
    label: '项目脚本 ' + input.commandId,
    directory: input.directory,
    display: { executable: invocation.displayExecutable, args: invocation.displayArgs },
    executable: invocation.spawnExecutable,
    args: invocation.spawnArgs,
    env: projectProcessEnvironment(),
    signal: options.signal,
    timeoutMs,
    ...(options.receipt ? { onProgress: (step) => options.receipt?.onStep(commandStepPreview(step, true)) } : {}),
  });
  const error = step.error || (step.state === 'timed_out' ? '项目命令超过 ' + Math.round(timeoutMs / 1000) + ' 秒，已终止。'
    : step.state === 'cancelled' ? '执行已取消。'
      : step.processError ? '无法启动项目命令，请检查本机包管理器与项目目录。'
        : step.state === 'failed' ? step.exitCode === null ? '项目命令未正常退出。' : '项目脚本以退出码 ' + step.exitCode + ' 结束。'
          : undefined);
  const errorCode = step.state === 'timed_out' ? 'COMMAND_TIMEOUT'
    : step.state === 'cancelled' ? 'COMMAND_CANCELLED'
      : step.processError ? processErrorCode(step.processError)
        : step.state === 'failed' && step.exitCode !== null ? 'PROJECT_COMMAND_EXITED_NONZERO'
          : step.state !== 'succeeded' ? 'PROCESS_TERMINATED' : undefined;
  if (options.receipt) options.receipt.onStep(commandStepPreview({ ...step, error }, true));
  return commandResult(input, step.executable, step.args, {
    exitCode: step.exitCode, stdout: step.stdout, stderr: step.stderr, durationMs: step.durationMs,
    timedOut: step.state === 'timed_out', cancelled: step.state === 'cancelled', outputTruncated: step.outputTruncated,
    ...(error ? { error } : {}), ...(errorCode ? { errorCode } : {}),
  });
}

function validateCommandDirectory(directory: string, roots: readonly string[]): AgentProjectCommandSelection {
  const authorized = validateAuthorizedDirectory(directory, roots);
  if (!authorized.ok) return authorized;
  const manifest = packageJson(authorized.directory);
  return 'error' in manifest ? { ok: false, reason: manifest.error } : authorized;
}

function selectDirectory(input: Parameters<AgentProjectCommandPort['selectDirectory']>[0]): AgentProjectCommandSelection {
  const requested = requestedProjectDirectory(input.instruction);
  if (requested.reason) return { ok: false, reason: requested.reason };
  const roots = input.authorizedRoots;
  if (requested.directory) return validateCommandDirectory(requested.directory, roots);
  if (input.preferredDirectory) return validateCommandDirectory(input.preferredDirectory, roots);
  const candidates = new Set<string>();
  for (const directory of [input.cwd, ...roots]) {
    const selected = validateCommandDirectory(directory, roots);
    if (selected.ok) candidates.add(selected.directory);
  }
  if (candidates.size === 1) return { ok: true, directory: [...candidates][0] };
  return { ok: false, reason: (candidates.size ? '有多个符合条件的项目，无法确定要执行哪一个。' : '没有找到可自动选用的项目。') + COMMAND_HINT };
}

export function createProjectCommandPort(options: CommandDependencies = {}): AgentProjectCommandPort {
  const getAuthorizedRoots = options.listAuthorizedRoots || (() => listFilesystemRoots());
  return {
    listAuthorizedRoots: getAuthorizedRoots,
    selectDirectory,
    validateDirectory: validateCommandDirectory,
    run: async (input, options = {}) => {
      const base = commandResult(input);
      if (!isAgentProjectCommandId(input.commandId)) return { ...base, error: '不支持的项目命令，只允许 test、lint、build 或 check。', errorCode: 'INVALID_COMMAND_ID' };
      const checked = validateCommandDirectory(input.directory, getAuthorizedRoots());
      if (!checked.ok) return { ...base, error: checked.reason, errorCode: 'PROJECT_PATH_REJECTED' };
      if (checked.directory !== input.directory) return { ...base, error: '项目目录已指向另一个位置，请重新确认。', errorCode: 'PROJECT_PATH_CHANGED' };
      const manifest = packageJson(checked.directory);
      if ('error' in manifest) return { ...base, directory: checked.directory, error: manifest.error, errorCode: 'PROJECT_MANIFEST_INVALID' };
      if (typeof manifest.scripts[input.commandId] !== 'string' || !String(manifest.scripts[input.commandId]).trim()) {
        return { ...base, directory: checked.directory, error: '项目 package.json 没有 ' + input.commandId + ' 脚本。', errorCode: 'PROJECT_SCRIPT_NOT_FOUND' };
      }
      const manager = selectPackageManager(checked.directory);
      if ('error' in manager) return { ...base, directory: checked.directory, error: manager.error, errorCode: 'PROJECT_PACKAGE_MANAGER_NOT_FOUND' };
      const args = ['run', input.commandId];
      return runProcess(
        { ...input, directory: checked.directory },
        processInvocation(manager.executable, args),
        options,
        agentCommandTimeoutMs(options.timeoutMs),
      );
    },
  };
}
