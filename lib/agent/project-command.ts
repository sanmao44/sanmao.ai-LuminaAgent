import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { Readable } from 'node:stream';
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

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_BYTES = 64 * 1024;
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
    const canonical = realpathSync.native(manifest);
    if (!inside(canonical, directory) || !statSync(canonical).isFile()) return { error: '项目 package.json 必须是项目内的普通文件。' };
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

function capture(stream: Readable) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  let truncated = false;
  stream.on('data', (chunk: Buffer) => {
    const remaining = Math.max(0, MAX_OUTPUT_BYTES - bytes);
    const accepted = chunk.subarray(0, remaining);
    if (accepted.length) chunks.push(accepted);
    bytes += accepted.length;
    if (accepted.length < chunk.length) truncated = true;
  });
  return () => {
    const buffer = Buffer.concat(chunks, bytes);
    if (!truncated) return { text: buffer.toString('utf8'), truncated };
    const decoder = new StringDecoder('utf8');
    // Do not call decoder.end() here: a byte cap may intentionally cut a
    // multibyte code point, and ending the decoder would emit U+FFFD for it.
    return { text: decoder.write(buffer), truncated };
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

function runProcess(input: AgentProjectCommandRequest, invocation: ProcessInvocation, signal: AbortSignal | undefined, timeoutMs: number) {
  const startedAt = performance.now();
  return new Promise<AgentProjectCommandResult>((resolve) => {
    let child: ChildProcessByStdio<null, Readable, Readable>;
    let stopped: 'timeout' | 'cancel' | undefined;
    let processError: { message: string; code?: string } | undefined;
    const base = () => commandResult(input, invocation.displayExecutable, invocation.displayArgs);
    if (signal?.aborted) {
      resolve({ ...base(), cancelled: true, error: '执行已取消。', errorCode: 'COMMAND_CANCELLED' });
      return;
    }
    try {
      child = spawn(invocation.spawnExecutable, invocation.spawnArgs, {
        cwd: input.directory,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '无法启动项目命令。';
      resolve({ ...base(), error: message, errorCode: 'PROCESS_START_FAILED' });
      return;
    }
    const stdout = capture(child.stdout);
    const stderr = capture(child.stderr);
    const stop = (kind: 'timeout' | 'cancel') => {
      if (stopped || child.exitCode !== null || child.signalCode !== null) return;
      stopped = kind;
      try { child.kill('SIGKILL'); } catch (error) { processError = { message: error instanceof Error ? error.message : '无法终止项目命令。' }; }
    };
    const abort = () => stop('cancel');
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    child.once('error', (error: NodeJS.ErrnoException) => { processError = { message: error.message, code: error.code }; });
    child.once('close', (exitCode) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      const out = stdout();
      const err = stderr();
      const error = stopped === 'timeout' ? '项目命令超过 ' + Math.round(timeoutMs / 1000) + ' 秒，已终止。'
        : stopped === 'cancel' ? '执行已取消。'
          : processError ? processError.message
            : exitCode !== null && exitCode !== 0 ? `项目脚本 ${input.commandId} 以退出码 ${exitCode} 结束。`
              : exitCode === null ? '项目命令未正常退出。' : undefined;
      const errorCode = stopped === 'timeout' ? 'COMMAND_TIMEOUT' as const
        : stopped === 'cancel' ? 'COMMAND_CANCELLED' as const
          : processError ? processErrorCode(processError.code)
            : exitCode !== null && exitCode !== 0 ? 'PROJECT_COMMAND_EXITED_NONZERO' as const
              : exitCode === null ? 'PROCESS_TERMINATED' as const : undefined;
      resolve(commandResult(input, invocation.displayExecutable, invocation.displayArgs, {
        exitCode,
        stdout: out.text,
        stderr: err.text,
        durationMs: Math.round(performance.now() - startedAt),
        timedOut: stopped === 'timeout',
        cancelled: stopped === 'cancel',
        outputTruncated: out.truncated || err.truncated,
        ...(error ? { error } : {}),
        ...(errorCode ? { errorCode } : {}),
      }));
    });
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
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
        options.signal,
        Math.max(1_000, Math.min(options.timeoutMs || DEFAULT_TIMEOUT_MS, 300_000)),
      );
    },
  };
}
