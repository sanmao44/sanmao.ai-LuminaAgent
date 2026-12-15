import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { isFixedPythonDependencyRestoreCommand, runProjectTerminalCommandInSandbox, type ProjectTerminalSandboxRunner } from './project-terminal-sandbox';
import { PROJECT_OBSERVATION_COMMAND } from './project-observation-command';
import { commandStepPreview } from './command-step-preview';
import { validateAuthorizedDirectory } from './project-typecheck';
import { listFilesystemRoots } from '@/lib/mcp/filesystem-roots';
import { isValidAgentProjectTerminalCommand, PROJECT_NPM_DEPENDENCY_RESTORE_COMMAND, PROJECT_PYTHON_DEPENDENCY_DIRECTORY, PROJECT_PYTHON_PIP_RESTORE_OPTIONS, type AgentProjectTerminalPort } from '@/packages/contracts/project-terminal';

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 300_000;

type TerminalDependencies = { listAuthorizedRoots?: () => readonly string[]; runSandboxedCommand?: ProjectTerminalSandboxRunner };

const NPM_REGISTRY = 'registry.npmjs.org';
const MAX_NPM_LOCKFILE_BYTES = 20 * 1024 * 1024;
const MAX_REQUIREMENTS_FILE_BYTES = 1024 * 1024;
const ALTERNATIVE_PACKAGE_LOCKFILES = ['pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'] as const;
const ALTERNATIVE_PYTHON_LOCKFILES = ['uv.lock', 'poetry.lock', 'Pipfile', 'Pipfile.lock', 'pylock.toml', 'pdm.lock'] as const;

export function projectNpmRestoreCommand(platform: NodeJS.Platform = process.platform) {
  return platform === 'win32' ? PROJECT_NPM_DEPENDENCY_RESTORE_COMMAND.windows : PROJECT_NPM_DEPENDENCY_RESTORE_COMMAND.posix;
}

function insideProject(file: string, directory: string) {
  const relative = path.relative(directory, file);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function pythonDependencyDirectory(directory: string) {
  const target = path.join(directory, PROJECT_PYTHON_DEPENDENCY_DIRECTORY);
  try {
    const metadata = lstatSync(target);
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) return undefined;
    const canonical = realpathSync.native(target);
    return insideProject(canonical, directory) ? canonical : undefined;
  } catch (error) {
    return error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT' ? target : undefined;
  }
}

function regularProjectFile(directory: string, name: string, maxBytes = MAX_NPM_LOCKFILE_BYTES) {
  const file = path.join(directory, name);
  const metadata = lstatSync(file);
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > maxBytes) return undefined;
  const canonical = realpathSync.native(file);
  return insideProject(canonical, directory) ? file : undefined;
}

function requirementsEntriesAreHashLocked(text: string) {
  const entries: string[] = [];
  let pending = '';
  for (const rawLine of text.replace(/^\uFEFF/u, '').split(/\r?\n/u)) {
    const line = rawLine.replace(/\s+#.*$/u, '').trim();
    if (!line || line.startsWith('#')) continue;
    const continued = /\\\s*$/u.test(line);
    const content = continued ? line.replace(/\\\s*$/u, '').trim() : line;
    pending = pending ? `${pending} ${content}` : content;
    if (continued) continue;
    entries.push(pending);
    pending = '';
    if (entries.length > 4096) return false;
  }
  if (pending || entries.length === 0) return false;

  return entries.every((entry) => {
    const tokens = entry.split(/\s+/u);
    const requirement = tokens.shift() || '';
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*(?:\[[A-Za-z0-9][A-Za-z0-9._,-]*\])?==[0-9][A-Za-z0-9.!+_-]*$/u.test(requirement)) return false;
    return tokens.length > 0 && tokens.every((token) => /^--hash=sha256:[a-f0-9]{64}$/iu.test(token));
  });
}

function lockedPythonDependenciesArePublic(directory: string) {
  try {
    const requirements = regularProjectFile(directory, 'requirements.txt', MAX_REQUIREMENTS_FILE_BYTES);
    if (!requirements || ALTERNATIVE_PYTHON_LOCKFILES.some(name => projectFileMayExist(directory, name))) return false;
    return requirementsEntriesAreHashLocked(readFileSync(requirements, 'utf8'));
  } catch {
    return false;
  }
}

function pythonRestoreCommandFor(failedCommand: string) {
  if (!failedCommand || /[;&|<>`\r\n]|\$\(/u.test(failedCommand)) return undefined;
  const match = /^(python(?:3(?:\.\d{1,2})?)?(?:\.exe)?|py(?:\.exe)?(?:\s+-3(?:\.\d{1,2})?)?)\s+\S/iu.exec(failedCommand);
  if (!match || /^\S+\s+-m\s+pip(?:\s|$)/iu.test(failedCommand)) return undefined;
  return `${match[1].replace(/\s+/gu, ' ')} ${PROJECT_PYTHON_PIP_RESTORE_OPTIONS}`;
}

function projectFileMayExist(directory: string, name: string) {
  try {
    lstatSync(path.join(directory, name));
    return true;
  } catch (error) {
    return !(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
  }
}

function lockedNpmDependenciesArePublic(directory: string) {
  try {
    const manifest = regularProjectFile(directory, 'package.json');
    const lockfile = regularProjectFile(directory, 'package-lock.json');
    if (!manifest || !lockfile) return false;

    const packageJson = JSON.parse(readFileSync(manifest, 'utf8')) as unknown;
    if (!packageJson || typeof packageJson !== 'object' || Array.isArray(packageJson)) return false;
    const packageManager = (packageJson as { packageManager?: unknown }).packageManager;
    if (packageManager !== undefined && (typeof packageManager !== 'string' || !/^npm@\d+(?:\.|$)/u.test(packageManager))) return false;
    if (ALTERNATIVE_PACKAGE_LOCKFILES.some(name => projectFileMayExist(directory, name))) return false;

    const npmrc = path.join(directory, '.npmrc');
    try {
      const config = lstatSync(npmrc);
      if (!config.isFile() || config.isSymbolicLink() || config.size > 64 * 1024) return false;
      const configLines = readFileSync(npmrc, 'utf8').split(/\r?\n/u)
        .map((line) => line.replace(/\s*[#;].*$/u, '').trim())
        .filter(Boolean);
      if (configLines.some(line => line.startsWith('['))) return false;
      const entries = configLines;
      if (entries.some((line) => {
        const separator = line.indexOf('=');
        if (separator <= 0) return true;
        const key = line.slice(0, separator).trim().toLowerCase();
        const value = line.slice(separator + 1).trim();
        if (key.includes('_auth') || key.includes('username') || key.includes('password')
          || key === 'proxy' || key.endsWith('-proxy') || key === 'cert' || key === 'key' || key === 'cafile' || key === 'ca'
          || key === 'strict-ssl' || key.startsWith('ssl-') || key === 'script-shell' || key === 'node-options') return true;
        if (key.includes('registry') && key !== 'registry' && !key.endsWith(':registry')) return true;
        if (key === 'registry' || key.endsWith(':registry')) {
          try {
            const registry = new URL(value);
            return registry.protocol !== 'https:' || registry.hostname !== NPM_REGISTRY || registry.username
              || registry.password || registry.port || registry.search || registry.hash || !['', '/'].includes(registry.pathname);
          } catch { return true; }
        }
        return false;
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

function npmScriptExists(directory: string, scriptName: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9:_-]{0,79}$/u.test(scriptName)) return false;
  try {
    const manifest = regularProjectFile(directory, 'package.json');
    if (!manifest) return false;
    const value: unknown = JSON.parse(readFileSync(manifest, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const scripts = (value as { scripts?: unknown }).scripts;
    return Boolean(scripts && typeof scripts === 'object' && !Array.isArray(scripts)
      && typeof (scripts as Record<string, unknown>)[scriptName] === 'string');
  } catch {
    return false;
  }
}

export function createProjectTerminalPort(dependencies: TerminalDependencies = {}): AgentProjectTerminalPort {
  const getAuthorizedRoots = dependencies.listAuthorizedRoots || (() => listFilesystemRoots());
  const runSandboxedCommand = dependencies.runSandboxedCommand || runProjectTerminalCommandInSandbox;
  const getAutomaticDependencyRestoreCommand = (directory: string, npmScript?: string) => {
    const checked = validateAuthorizedDirectory(directory, getAuthorizedRoots());
    return checked.ok && checked.directory === directory && lockedNpmDependenciesArePublic(checked.directory)
      && (npmScript === undefined || npmScriptExists(checked.directory, npmScript))
      ? projectNpmRestoreCommand() : undefined;
  };
  const getAutomaticPythonDependencyRestoreCommand = (directory: string, failedCommand: string) => {
    const checked = validateAuthorizedDirectory(directory, getAuthorizedRoots());
    const command = pythonRestoreCommandFor(failedCommand);
    return checked.ok && checked.directory === directory && command && pythonDependencyDirectory(checked.directory)
      && lockedPythonDependenciesArePublic(checked.directory)
      ? command : undefined;
  };
  return {
    observationCommand: PROJECT_OBSERVATION_COMMAND,
    automaticDependencyRestoreCommand: getAutomaticDependencyRestoreCommand,
    automaticPythonDependencyRestoreCommand: getAutomaticPythonDependencyRestoreCommand,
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
      const npmRegistryRestore = command === getAutomaticDependencyRestoreCommand(checked.directory);
      const pythonIndexRestore = isFixedPythonDependencyRestoreCommand(command)
        && Boolean(pythonDependencyDirectory(checked.directory))
        && lockedPythonDependenciesArePublic(checked.directory);
      const report = (step: Parameters<typeof commandStepPreview>[0]) => runOptions.receipt?.onStep(commandStepPreview(step, true));
      const step = await runSandboxedCommand({ command, directory: checked.directory,
        ...(npmRegistryRestore ? { networkProfile: 'npm-registry' as const } : pythonIndexRestore ? { networkProfile: 'python-pypi' as const } : {}) }, {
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
