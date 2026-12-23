import { createHash, randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { agentCommandTimeoutMs } from '@/packages/contracts/local-command';
import { isFixedPythonDependencyRestoreCommand, runProjectTerminalCommandInSandbox, type ProjectTerminalSandboxRunner } from './project-terminal-sandbox';
import { PROJECT_OBSERVATION_COMMAND } from './project-observation-command';
import { commandStepPreview } from './command-step-preview';
import { ensureBunToolchain, findBunToolchain, type BunToolchainResult } from './bun-toolchain-runtime';
import { bunInvocationFor, bunToolchainMissing, requestedBunVersion } from './project-terminal-bun';
import { bunLockfileHasOnlyPublicNpmPackages } from './project-terminal-bun-lockfile';
import { ensureGoToolchain, type GoToolchainResult } from './go-toolchain-runtime';
import { ensureDotnetToolchain, type DotnetToolchainResult } from './dotnet-toolchain-runtime';
import { ensurePythonToolchain, findPythonToolchain, type PythonToolchainResult } from './python-toolchain-runtime';
import { ensureJavaToolchain, findJavaToolchain, type JavaToolchainResult } from './java-toolchain-runtime';
import { javaInvocationFor, javaToolchainMissing, javaToolchainRequest } from './project-terminal-java';
import { ensureRustToolchain, findRustToolchainRoot, rustToolchainRequest, type EnsureRustToolchainOptions, type RustToolchainResult } from './rust-toolchain-runtime';
import { cargoCacheHasNoConfiguration, cargoRestoreCommandFor, hasCargoManifest, safeCargoCacheDirectory, trustedCargoLockfile } from './project-terminal-cargo';
import { dotnetRestoreCommandFor, dotnetSdkRecoveryEligible, requestedDotnetSdkVersion, safeDotnetPackageCacheDirectory, trustedDotnetProject } from './project-terminal-dotnet';
import { validateAuthorizedDirectory } from './project-typecheck';
import { listFilesystemRoots } from '@/lib/mcp/filesystem-roots';
import { resolveLocalDataDir } from '@/lib/data-paths';
import { readProjectTerminalSupervisorSnapshot, spawnProjectTerminalSupervisorProcess } from './project-terminal-supervisor-client';
import type { AgentProjectTerminalSupervisorToolchainSetup } from '@/packages/contracts/project-terminal';
import { AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_ENTRIES, AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_FILE_BYTES, AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_FILES, AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_TOTAL_BYTES, readAgentProjectWorkspaceSnapshot, isFixedBunDependencyRestoreCommand, isFixedCargoDependencyRestoreCommand, isValidAgentProjectTerminalCommand, PROJECT_CARGO_DEPENDENCY_RESTORE_COMMAND, PROJECT_DOTNET_DEPENDENCY_RESTORE_COMMAND, PROJECT_NPM_DEPENDENCY_RESTORE_COMMAND, PROJECT_PYTHON_DEPENDENCY_DIRECTORY, PROJECT_PYTHON_PIP_RESTORE_OPTIONS, projectBunDependencyRestoreCommand, projectPnpmDependencyRestoreCommand, projectYarnDependencyRestoreCommand, type AgentProjectPackageManager, type AgentProjectTerminalPort, type AgentProjectWorkspaceSnapshot } from '@/packages/contracts/project-terminal';

type PreparedToolchain = {
  kind: AgentProjectTerminalSupervisorToolchainSetup['kind'];
  rootDirectory: string;
  supervisorJobId?: string;
};
type ToolchainSetupProgress = { stage: string; version: string; downloadedBytes?: number; totalBytes?: number };
type PrepareToolchainUnderSupervisor = (input: {
  id: string;
  setup: AgentProjectTerminalSupervisorToolchainSetup;
  signal: AbortSignal;
  dataDirectory: string;
  onStarted?: (id: string, setup: AgentProjectTerminalSupervisorToolchainSetup) => Promise<void>;
  onProgress?: (progress: ToolchainSetupProgress) => void;
}) => Promise<{ rootDirectory: string }>;

type TerminalDependencies = {
  listAuthorizedRoots?: () => readonly string[];
  runSandboxedCommand?: ProjectTerminalSandboxRunner;
  prepareToolchainUnderSupervisor?: PrepareToolchainUnderSupervisor;
  getDataDirectory?: () => string;
  ensureBunToolchain?: (options: Parameters<typeof ensureBunToolchain>[0]) => Promise<BunToolchainResult>;
  findBunToolchain?: typeof findBunToolchain;
  ensureGoToolchain?: (options: Parameters<typeof ensureGoToolchain>[0]) => Promise<GoToolchainResult>;
  ensureDotnetToolchain?: (options: Parameters<typeof ensureDotnetToolchain>[0]) => Promise<DotnetToolchainResult>;
  ensurePythonToolchain?: (options: Parameters<typeof ensurePythonToolchain>[0]) => Promise<PythonToolchainResult>;
  ensureJavaToolchain?: (options: Parameters<typeof ensureJavaToolchain>[0]) => Promise<JavaToolchainResult>;
  findJavaToolchain?: typeof findJavaToolchain;
  ensureRustToolchain?: (options: EnsureRustToolchainOptions) => Promise<RustToolchainResult>;
  findRustToolchainRoot?: (dataDirectory: string, platform?: NodeJS.Platform, arch?: NodeJS.Architecture) => Promise<string | undefined>;
};


async function prepareToolchainUnderSupervisor(input: Parameters<PrepareToolchainUnderSupervisor>[0]) {
  await input.onStarted?.(input.id, input.setup);
  const processHandle = await spawnProjectTerminalSupervisorProcess({
    id: input.id,
    request: { kind: 'toolchain_setup', setup: input.setup },
    retainUntilAck: true,
    dataDirectory: input.dataDirectory,
    root: process.cwd(),
  });
  let pending = '';
  const receive = (chunk: Buffer | string) => {
    pending += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk;
    while (true) {
      const newline = pending.indexOf('\n');
      if (newline < 0) break;
      const line = pending.slice(0, newline);
      pending = pending.slice(newline + 1);
      try {
        const event = JSON.parse(line) as Record<string, unknown>;
        if (event.event !== 'toolchain_progress' || typeof event.stage !== 'string' || typeof event.version !== 'string') continue;
        input.onProgress?.({
          stage: event.stage,
          version: event.version,
          ...(Number.isSafeInteger(event.downloadedBytes) ? { downloadedBytes: event.downloadedBytes as number } : {}),
          ...(Number.isSafeInteger(event.totalBytes) ? { totalBytes: event.totalBytes as number } : {}),
        });
      } catch { /* Ignore malformed progress; the supervisor's terminal result remains authoritative. */ }
    }
  };
  processHandle.standardOutput?.on('data', receive);
  const abort = () => processHandle.kill();
  input.signal.addEventListener('abort', abort, { once: true });
  if (input.signal.aborted) abort();
  try {
    await processHandle.wait();
    if (input.signal.aborted) throw new Error('工具链自动准备已取消。');
    const snapshot = await readProjectTerminalSupervisorSnapshot({
      id: input.id,
      dataDirectory: input.dataDirectory,
      root: process.cwd(),
    });
    if (!snapshot) throw new Error('终端监督进程没有返回工具链准备结果。');
    if (snapshot.state !== 'succeeded') throw new Error(snapshot.error || '工具链自动准备没有完成。');
    const rootDirectory = snapshot.result?.toolchainRootDirectory;
    if (!rootDirectory) throw new Error('工具链准备成功，但没有返回可验证的安装目录。');
    return { rootDirectory };
  } finally {
    input.signal.removeEventListener('abort', abort);
    try { processHandle.dispose(); } catch { /* Preserve the confirmed supervisor result. */ }
  }
}

const NPM_REGISTRY = 'registry.npmjs.org';
const YARN_REGISTRY = 'registry.yarnpkg.com';
const MAX_NPM_LOCKFILE_BYTES = 20 * 1024 * 1024;
const MAX_REQUIREMENTS_FILE_BYTES = 1024 * 1024;
const MAX_GO_MOD_FILE_BYTES = 1024 * 1024;
const MAX_GO_SUM_FILE_BYTES = 20 * 1024 * 1024;
const WORKSPACE_SNAPSHOT_EXCLUDED_DIRECTORIES = new Set([
  '.data', '.git', '.next', '.turbo', '.cache', '.sanmao-agent-python-deps',
  '.venv', 'venv', '.npm', '.yarn', '.gradle', '.output', '.parcel-cache', '.pytest_cache',
  '__pycache__', 'build', 'node_modules', 'bower_components', 'coverage', 'dist',
  'out', 'target', 'vendor', 'playwright-report', 'test-results',
]);
const ALTERNATIVE_PACKAGE_LOCKFILES = ['pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'] as const;
const BUN_ALTERNATIVE_PACKAGE_LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb'] as const;
const BUN_UNSUPPORTED_CONFIG_FILES = ['bunfig.toml', '.bunfig.toml'] as const;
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

type PythonInvocation = { commandName: string; launcher?: boolean; requestedMinor?: string };

function pythonInvocationFor(command: string, platform: NodeJS.Platform): PythonInvocation | null {
  const match = /^(?:"([^"]+)"|'([^']+)'|([^\s]+))(?:\s+(.*))?$/u.exec(command.trim());
  const executable = match?.[1] || match?.[2] || match?.[3] || '';
  const basename = path.basename(executable).toLowerCase();
  const python = /^python(?:3(?:\.(\d{1,2}))?)?(?:\.exe)?$/u.exec(basename);
  if (python) return { commandName: basename, ...(python[1] ? { requestedMinor: python[1] } : {}) };
  if (platform !== 'win32' || !/^py(?:\.exe)?$/u.test(basename)) return null;
  const args = (match?.[4] || '').trim();
  if (/^-0(?:\s|$)/u.test(args)) return null;
  const launcher = /^-3(?:\.(\d{1,2}))?(?:\s|$)/u.exec(args);
  return { commandName: basename, launcher: true, ...(launcher?.[1] ? { requestedMinor: launcher[1] } : {}) };
}

function commandUsingPrivatePython(command: string, invocation: PythonInvocation) {
  if (!invocation.launcher) return command;
  const executable = /^(?:"[^"]+"|'[^']+'|[^\s]+)/u.exec(command.trim())?.[0] || '';
  if (!executable) return command;
  const remainder = command.trim().slice(executable.length).trimStart();
  const launcherVersion = /^-3(?:\.\d{1,2})?(?:\s+|$)/iu.exec(remainder);
  const pythonArguments = (launcherVersion ? remainder.slice(launcherVersion[0].length) : remainder).trimStart();
  return pythonArguments ? `python ${pythonArguments}` : 'python';
}

function requestedPythonMinor(directory: string, invocation: PythonInvocation) {
  if (invocation.requestedMinor) return invocation.requestedMinor;
  try {
    const versionFile = regularProjectFile(directory, '.python-version', 256);
    if (!versionFile) return undefined;
    const match = /^3\.(\d{1,2})(?:\.\d+)?$/u.exec(readFileSync(versionFile, 'utf8').trim());
    return match?.[1];
  } catch { return undefined; }
}

function safeGoCacheDirectory(directory: string, dataDirectory: string): string | undefined {
  try {
    mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
    const dataRoot = realpathSync.native(dataDirectory);
    const projectIdentity = process.platform === 'win32' ? directory.toLowerCase() : directory;
    const digest = createHash('sha256').update(projectIdentity).digest('hex');
    let current = dataRoot;
    for (const segment of ['agent', 'project-dependency-cache', 'go', digest, 'pkg', 'mod']) {
      current = path.join(current, segment);
      try {
        const metadata = lstatSync(current);
        if (!metadata.isDirectory() || metadata.isSymbolicLink()) return undefined;
      } catch (error) {
        if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') return undefined;
        try { mkdirSync(current, { mode: 0o700 }); }
        catch (createError) {
          if (!createError || typeof createError !== 'object' || !('code' in createError) || createError.code !== 'EEXIST') return undefined;
        }
        const metadata = lstatSync(current);
        if (!metadata.isDirectory() || metadata.isSymbolicLink()) return undefined;
      }
    }
    const canonical = realpathSync.native(current);
    return insideProject(canonical, dataRoot) ? canonical : undefined;
  } catch {
    return undefined;
  }
}

function trustedGoModuleFiles(directory: string): boolean {
  try {
    const goModPath = regularProjectFile(directory, 'go.mod', MAX_GO_MOD_FILE_BYTES);
    const goSumPath = regularProjectFile(directory, 'go.sum', MAX_GO_SUM_FILE_BYTES);
    if (!goModPath || !goSumPath || projectFileMayExist(directory, 'go.work')) return false;

    const goMod = readFileSync(goModPath, 'utf8');
    const directives = goMod.replace(/^\uFEFF/u, '').split(/\r?\n/u)
      .map((line) => line.replace(/\s+\/\/.*$/u, '').trim())
      .filter(Boolean);
    if (directives.some((line) => /^replace(?:\s|\()/u.test(line))) return false;

    const requirements: Array<{ module: string; version: string }> = [];
    let inRequireBlock = false;
    for (const line of directives) {
      if (!inRequireBlock && /^require\s*\($/u.test(line)) { inRequireBlock = true; continue; }
      if (inRequireBlock && line === ')') { inRequireBlock = false; continue; }
      const requirement = inRequireBlock
        ? /^([^\s]+)\s+(v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)(?:\s+\/\/\s*indirect)?$/u.exec(line)
        : /^require\s+([^\s]+)\s+(v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)(?:\s+\/\/\s*indirect)?$/u.exec(line);
      if (!requirement) continue;
      const module = requirement[1];
      if (!/^[A-Za-z0-9][A-Za-z0-9.-]*\/[^\s\\:]+$/u.test(module)) return false;
      requirements.push({ module, version: requirement[2] });
      if (requirements.length > 4096) return false;
    }
    if (inRequireBlock || requirements.length === 0) return false;

    const goSum = readFileSync(goSumPath, 'utf8');
    const sums = goSum.replace(/^\uFEFF/u, '').split(/\r?\n/u).filter(Boolean);
    if (!sums.length || sums.length > 100_000) return false;
    const validSums = new Set<string>();
    for (const line of sums) {
      const match = /^([^\s]+)\s+(v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?(?:\/go\.mod)?)\s+h1:([A-Za-z0-9+/]+={0,2})$/u.exec(line);
      if (!match) return false;
      const digest = Buffer.from(match[3], 'base64');
      if (digest.byteLength !== 32 || digest.toString('base64') !== match[3]) return false;
      validSums.add(`${match[1]} ${match[2]}`);
    }
    const escapeModule = (module: string) => module.replace(/[A-Z]/gu, (letter) => `!${letter.toLowerCase()}`);
    return requirements.every(({ module, version }) => {
      const escaped = escapeModule(module);
      return validSums.has(`${escaped} ${version}`) || validSums.has(`${escaped} ${version}/go.mod`);
    });
  } catch {
    return false;
  }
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

function goRestoreCommandFor(failedCommand: string) {
  if (!failedCommand || /[;&|<>`\r\n]|\$\(/u.test(failedCommand)) return undefined;
  return /^go(?:\.exe)?\s+(?:test|run|build|vet|list)\b/iu.test(failedCommand) ? 'go mod download' : undefined;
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
    if (!projectRegistryConfigurationIsPublic(directory)) return false;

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

function projectRegistryConfigurationIsPublic(directory: string) {
  const npmrc = path.join(directory, '.npmrc');
  try {
    const config = lstatSync(npmrc);
    if (!config.isFile() || config.isSymbolicLink() || config.size > 64 * 1024) return false;
    const configLines = readFileSync(npmrc, 'utf8').split(/\r?\n/u)
      .map((line) => line.replace(/\s*[#;].*$/u, '').trim())
      .filter(Boolean);
    if (configLines.some(line => line.startsWith('['))) return false;
    if (configLines.some((line) => {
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
    return true;
  } catch (error) {
    return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
  }
}

function pnpmLockfileHasOnlyPublicRegistryPackages(text: string) {
  if (text.includes('\\') || !/^lockfileVersion:\s*['"]?9\.0['"]?\s*$/mu.test(text)
    || !/^importers:\s*$/mu.test(text) || !/^packages:\s*$/mu.test(text) || !/^snapshots:\s*$/mu.test(text)
    || /(?:git\+|git:|ssh:|file:|link:|workspace:|portal:|github:|gitlab:|bitbucket:)/iu.test(text)
    || /^\s*(?:repo|commit|directory):/mu.test(text)) return false;

  for (const match of text.matchAll(/\bhttps?:\/\/[^\s'"<>]+/giu)) {
    const value = match[0].replace(/[,)\]}]+$/u, '');
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.hostname !== NPM_REGISTRY || url.username || url.password
        || url.port || url.search || url.hash) return false;
    } catch { return false; }
  }

  const packageBlocks: string[] = [];
  let inPackages = false;
  let currentBlock: string[] = [];
  for (const line of text.split(/\r?\n/u)) {
    if (!inPackages) {
      inPackages = /^packages:\s*$/u.test(line);
      continue;
    }
    if (line && !/^\s/u.test(line) && !/^#/u.test(line)) break;
    if (/^  \S/u.test(line) && !/^    /u.test(line) && !/^  #/u.test(line)) {
      if (currentBlock.length) packageBlocks.push(currentBlock.join('\n'));
      currentBlock = [line];
    } else if (currentBlock.length) currentBlock.push(line);
  }
  if (currentBlock.length) packageBlocks.push(currentBlock.join('\n'));
  if (!packageBlocks.length) return false;

  return packageBlocks.every((block) => {
    const resolution = block.search(/^    resolution:/mu);
    if (resolution < 0) return false;
    return /\bintegrity:\s*['"]?sha(?:256|384|512)-[A-Za-z0-9+/]+={0,2}/iu.test(block.slice(resolution));
  });
}

function yarnIntegrityIsValid(value: string) {
  return value.split(/\s+/u).every((entry) => {
    const match = /^sha(256|384|512)-([A-Za-z0-9+/]+={0,2})$/u.exec(entry);
    if (!match) return false;
    const byteLength = Number(match[1]) / 8;
    const digest = Buffer.from(match[2], 'base64');
    return digest.byteLength === byteLength && digest.toString('base64') === match[2];
  });
}

function yarnLockfileHasTrustedNpmPackages(text: string, managerMajor: number) {
  if (!text || text.length > MAX_NPM_LOCKFILE_BYTES || text.includes('\\')) return false;
  const lines = text.replace(/^\uFEFF/u, '').split(/\r?\n/u);
  const blocks: string[][] = [];
  let current: string[] | undefined;
  for (const line of lines) {
    if (!line || /^\s*#/u.test(line)) continue;
    if (!/^\s/u.test(line)) {
      current = [line];
      blocks.push(current);
    } else if (current) current.push(line);
  }

  if (managerMajor === 1) {
    if (!/^# yarn lockfile v1\s*$/mu.test(text) || !blocks.length) return false;
    return blocks.every((block) => {
      const body = block.join('\n');
      const resolved = /^ {2}resolved\s+"([^"\r\n]+)"\s*$/mu.exec(body)?.[1];
      const integrity = /^ {2}integrity\s+(\S+(?:\s+\S+)*)\s*$/mu.exec(body)?.[1];
      if (!resolved || !integrity || !yarnIntegrityIsValid(integrity)) return false;
      try {
        const url = new URL(resolved);
        return url.protocol === 'https:' && [NPM_REGISTRY, YARN_REGISTRY].includes(url.hostname)
          && !url.username && !url.password && !url.port && !url.search
          && (!url.hash || /^#[a-f0-9]{40}$/iu.test(url.hash));
      } catch { return false; }
    });
  }

  if (!/^__metadata:\s*$/mu.test(text)) return false;
  const packageBlocks = blocks.filter((block) => block[0] !== '__metadata:');
  const workspaceRoots = packageBlocks.filter((block) => /^ {2}resolution:\s*["']?.+@workspace:\.["']?\s*$/mu.test(block.join('\n')));
  const packages = packageBlocks.filter(block => !workspaceRoots.includes(block));
  return workspaceRoots.length <= 1 && packages.length > 0 && packages.every((block) => {
    const body = block.join('\n');
    const resolution = /^ {2}resolution:\s*["']?([^"'\r\n]+?)["']?\s*$/mu.exec(body)?.[1];
    return Boolean(resolution && /@npm:\S+$/u.test(resolution)
      && /^ {2}checksum:\s*\S+\s*$/mu.test(body));
  });
}

function yarnConfigurationIsSafe(directory: string, managerMajor: number) {
  try {
    const file = regularProjectFile(directory, '.yarnrc', 64 * 1024);
    if (file) {
      const lines = readFileSync(file, 'utf8').split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
      if (!lines.every(line => line === 'cache-folder ".yarn/cache"' || line === 'ignore-scripts true'
        || line === 'registry "https://registry.npmjs.org"')) return false;
    }
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) return false;
  }
  for (const candidate of ['.yarn', path.join('.yarn', 'cache')]) {
    try {
      const target = path.join(directory, candidate);
      const metadata = lstatSync(target);
      if (!metadata.isDirectory() || metadata.isSymbolicLink() || !insideProject(realpathSync.native(target), directory)) return false;
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) return false;
    }
  }
  if (managerMajor === 1) return !projectFileMayExist(directory, '.yarnrc.yml');
  try {
    const file = regularProjectFile(directory, '.yarnrc.yml', 64 * 1024);
    if (!file) return false;
    return readFileSync(file, 'utf8').split(/\r?\n/u).every((line) => {
      const value = line.trim();
      return !value || value.startsWith('#') || /^nodeLinker:\s*(?:node-modules|pnp)\s*$/u.test(value)
        || /^cacheFolder:\s*\.yarn\/cache\s*$/u.test(value)
        || /^enableGlobalCache:\s*false\s*$/u.test(value)
        || /^enableScripts:\s*false\s*$/u.test(value)
        || /^npmRegistryServer:\s*"https:\/\/registry\.npmjs\.org"\s*$/u.test(value);
    });
  } catch (error) {
    return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
  }
}

function trustedYarnManagerVersion(directory: string) {
  try {
    const manifest = regularProjectFile(directory, 'package.json');
    const lockfile = regularProjectFile(directory, 'yarn.lock');
    if (!manifest || !lockfile || !projectRegistryConfigurationIsPublic(directory)
      || ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb']
        .some(name => projectFileMayExist(directory, name))) return undefined;

    const packageJson = JSON.parse(readFileSync(manifest, 'utf8')) as unknown;
    if (!packageJson || typeof packageJson !== 'object' || Array.isArray(packageJson)) return undefined;
    const record = packageJson as { packageManager?: unknown; workspaces?: unknown };
    if (typeof record.packageManager !== 'string' || record.workspaces !== undefined) return undefined;
    const manager = /^yarn@([1-9]\d{0,7}\.\d{1,8}\.\d{1,8})(\+sha(?:224\.[a-f0-9]{56}|512\.[a-f0-9]{128}))$/iu.exec(record.packageManager);
    if (!manager || !manager[2] || !yarnConfigurationIsSafe(directory, Number(manager[1].split('.')[0]))) return undefined;

    const lockText = readFileSync(lockfile, 'utf8');
    return yarnLockfileHasTrustedNpmPackages(lockText, Number(manager[1].split('.')[0])) ? `${manager[1]}${manager[2] || ''}` : undefined;
  } catch {
    return undefined;
  }
}

function trustedPnpmManagerVersion(directory: string) {
  try {
    const manifest = regularProjectFile(directory, 'package.json');
    const lockfile = regularProjectFile(directory, 'pnpm-lock.yaml');
    if (!manifest || !lockfile || !projectRegistryConfigurationIsPublic(directory)
      || ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'bun.lock', 'bun.lockb']
        .some(name => projectFileMayExist(directory, name))
      || projectFileMayExist(directory, 'pnpm-workspace.yaml')) return undefined;

    const packageJson = JSON.parse(readFileSync(manifest, 'utf8')) as unknown;
    if (!packageJson || typeof packageJson !== 'object' || Array.isArray(packageJson)) return undefined;
    const record = packageJson as { packageManager?: unknown; workspaces?: unknown; pnpm?: unknown };
    if (typeof record.packageManager !== 'string') return undefined;
    const manager = /^pnpm@([1-9]\d{0,7})\.\d{1,8}\.\d{1,8}$/u.exec(record.packageManager);
    const managerMajor = manager ? Number(manager[1]) : Number.NaN;
    if (!manager || !Number.isSafeInteger(managerMajor) || managerMajor < 9 || record.workspaces !== undefined) return undefined;
    if (record.pnpm && typeof record.pnpm === 'object' && !Array.isArray(record.pnpm)
      && 'configDependencies' in record.pnpm) return undefined;

    const lockText = readFileSync(lockfile, 'utf8');
    return pnpmLockfileHasOnlyPublicRegistryPackages(lockText) ? record.packageManager.slice('pnpm@'.length) : undefined;
  } catch {
    return undefined;
  }
}

function trustedBunManagerVersion(directory: string) {
  try {
    const manifest = regularProjectFile(directory, 'package.json');
    const lockfile = regularProjectFile(directory, 'bun.lock');
    if (!manifest || !lockfile || !projectRegistryConfigurationIsPublic(directory)
      || BUN_ALTERNATIVE_PACKAGE_LOCKFILES.some(name => projectFileMayExist(directory, name))
      || BUN_UNSUPPORTED_CONFIG_FILES.some(name => projectFileMayExist(directory, name))) return undefined;

    const packageJson = JSON.parse(readFileSync(manifest, 'utf8')) as unknown;
    if (!packageJson || typeof packageJson !== 'object' || Array.isArray(packageJson)) return undefined;
    const record = packageJson as { packageManager?: unknown; workspaces?: unknown };
    if (typeof record.packageManager !== 'string' || record.workspaces !== undefined) return undefined;
    const manager = /^bun@(\d{1,3}\.\d{1,3}\.\d{1,4})$/u.exec(record.packageManager);
    if (!manager || !bunLockfileHasOnlyPublicNpmPackages(readFileSync(lockfile, 'utf8'))) return undefined;
    return manager[1];
  } catch {
    return undefined;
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
  const prepareToolchainInSupervisor = dependencies.prepareToolchainUnderSupervisor || prepareToolchainUnderSupervisor;
  const getDataDirectory = dependencies.getDataDirectory || resolveLocalDataDir;
  const prepareBun = dependencies.ensureBunToolchain || ensureBunToolchain;
  const findBunRuntime = dependencies.findBunToolchain || findBunToolchain;
  const prepareGoToolchain = dependencies.ensureGoToolchain || ensureGoToolchain;
  const prepareDotnetToolchain = dependencies.ensureDotnetToolchain || ensureDotnetToolchain;
  const preparePythonToolchain = dependencies.ensurePythonToolchain || ensurePythonToolchain;
  const prepareJavaToolchain = dependencies.ensureJavaToolchain || ensureJavaToolchain;
  const findJavaRuntime = dependencies.findJavaToolchain || findJavaToolchain;
  const prepareRust = dependencies.ensureRustToolchain || ensureRustToolchain;
  const findRustRoot = dependencies.findRustToolchainRoot || findRustToolchainRoot;
  const getAutomaticDependencyRestoreCommand = (directory: string, scriptName?: string, packageManager?: AgentProjectPackageManager) => {
    const checked = validateAuthorizedDirectory(directory, getAuthorizedRoots());
    if (!checked.ok || checked.directory !== directory || (scriptName !== undefined && !npmScriptExists(directory, scriptName))) return undefined;
    if ((!packageManager || packageManager === 'npm') && lockedNpmDependenciesArePublic(directory)) return projectNpmRestoreCommand();
    if (!packageManager || packageManager === 'pnpm') {
      const version = trustedPnpmManagerVersion(directory);
      if (version) return projectPnpmDependencyRestoreCommand(version, process.platform);
    }
    if (!packageManager || packageManager === 'yarn') {
      const version = trustedYarnManagerVersion(directory);
      if (version) return projectYarnDependencyRestoreCommand(version, process.platform);
    }
    if (!packageManager || packageManager === 'bun') {
      const version = trustedBunManagerVersion(directory);
      if (version) return projectBunDependencyRestoreCommand(version);
    }
    return undefined;
  };
  const getAutomaticPythonDependencyRestoreCommand = (directory: string, failedCommand: string) => {
    const checked = validateAuthorizedDirectory(directory, getAuthorizedRoots());
    const command = pythonRestoreCommandFor(failedCommand);
    return checked.ok && checked.directory === directory && command && pythonDependencyDirectory(checked.directory)
      && lockedPythonDependenciesArePublic(checked.directory)
      ? command : undefined;
  };
  const getAutomaticGoDependencyRestoreCommand = (directory: string, failedCommand: string) => {
    const checked = validateAuthorizedDirectory(directory, getAuthorizedRoots());
    const command = goRestoreCommandFor(failedCommand);
    return checked.ok && checked.directory === directory && command && trustedGoModuleFiles(directory)
      ? command : undefined;
  };
  const getAutomaticCargoDependencyRestoreCommand = (directory: string, failedCommand: string) => {
    const checked = validateAuthorizedDirectory(directory, getAuthorizedRoots());
    const command = cargoRestoreCommandFor(failedCommand);
    return checked.ok && checked.directory === directory && command && trustedCargoLockfile(directory)
      ? command : undefined;
  };
  const getAutomaticDotnetDependencyRestoreCommand = (directory: string, failedCommand: string) => {
    const checked = validateAuthorizedDirectory(directory, getAuthorizedRoots());
    const command = dotnetRestoreCommandFor(failedCommand);
    return checked.ok && checked.directory === directory && command && trustedDotnetProject(directory)
      ? command : undefined;
  };
  const getAutomaticRustToolchainRequest = (directory: string, failedCommand: string) => {
    const checked = validateAuthorizedDirectory(directory, getAuthorizedRoots());
    if (!checked.ok || checked.directory !== directory) return undefined;
    return rustToolchainRequest(directory, failedCommand);
  };
  const snapshotWorkspace = async (directory: string): Promise<AgentProjectWorkspaceSnapshot | null> => {
    const checked = validateAuthorizedDirectory(directory, getAuthorizedRoots());
    if (!checked.ok || checked.directory !== directory) return null;
    const directoryKey = createHash('sha256')
      .update(process.platform === 'win32' ? path.resolve(checked.directory).toLowerCase() : path.resolve(checked.directory))
      .digest('hex');
    const script = [
      "const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib')",
      `const maxFiles=${AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_FILES},maxEntries=${AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_ENTRIES},maxFile=${AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_FILE_BYTES},maxTotal=${AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_TOTAL_BYTES},maxOutput=44000,excluded=new Set(${JSON.stringify([...WORKSPACE_SNAPSHOT_EXCLUDED_DIRECTORIES])})`,
      `const key='${directoryKey}',files=[];let complete=true,total=0,visitedEntries=0,stopped=false`,
      "function visit(dir,rel,depth){if(stopped)return;if(depth>32){complete=false;return}let handle;try{handle=fs.opendirSync(dir)}catch{complete=false;return}let reachedEnd=false;try{for(;;){let entry;try{entry=handle.readSync()}catch{complete=false;break}if(entry===null){reachedEnd=true;break}visitedEntries++;if(visitedEntries>maxEntries){complete=false;stopped=true;break}const name=entry.name,child=path.join(dir,name),relative=rel?path.join(rel,name):name;if(entry.isDirectory()){const lower=name.toLowerCase();if(!excluded.has(lower)&&!lower.startsWith('.next-'))visit(child,relative,depth+1);if(stopped)break;continue}if(!entry.isFile()){if(entry.isSymbolicLink())complete=false;continue}if(files.length>=maxFiles){complete=false;stopped=true;break}try{const before=fs.lstatSync(child);if(!before.isFile()||before.isSymbolicLink()||before.size>maxFile||relative.length>640||total+before.size>maxTotal){complete=false;continue}const body=fs.readFileSync(child),after=fs.lstatSync(child);if(!after.isFile()||after.isSymbolicLink()||after.size!==before.size||after.mtimeMs!==before.mtimeMs)complete=false;if(body.length>maxFile||total+body.length>maxTotal){complete=false;continue}total+=body.length;files.push({path:relative.split(path.sep).join('/'),digest:crypto.createHash('sha256').update(body).digest('hex'),size:body.length})}catch{complete=false}}}finally{if(!reachedEnd){try{handle.closeSync()}catch{complete=false}}}}",
      "visit(process.cwd(),'',0);files.sort((a,b)=>a.path.localeCompare(b.path));",
      "let payload={version:1,directoryKey:key,complete,files},zipped=zlib.gzipSync(JSON.stringify(payload));while(zipped.length>maxOutput&&files.length){files.splice(Math.max(1,Math.ceil(files.length/10)));payload={version:1,directoryKey:key,complete:false,files};zipped=zlib.gzipSync(JSON.stringify(payload))}process.stdout.write(zipped.toString('base64'))",
    ].join(';');
    const command = `node -e "eval(Buffer.from('${Buffer.from(script).toString('base64')}','base64').toString())"`;
    try {
      const result = await runSandboxedCommand({ command, directory: checked.directory }, {
        id: 'agent-workspace-snapshot', label: '只读工作区快照', readOnly: true, timeoutMs: 120_000,
      });
      if (result.state !== 'succeeded' || result.outputTruncated || !result.stdout.trim()) return null;
      const snapshot = readAgentProjectWorkspaceSnapshot(JSON.parse(gunzipSync(Buffer.from(result.stdout.trim(), 'base64')).toString('utf8')));
      return snapshot?.directoryKey === directoryKey ? snapshot : null;
    } catch { return null; }
  };
  return {
    observationCommand: PROJECT_OBSERVATION_COMMAND,
    automaticDependencyRestoreCommand: getAutomaticDependencyRestoreCommand,
    automaticPythonDependencyRestoreCommand: getAutomaticPythonDependencyRestoreCommand,
    automaticGoDependencyRestoreCommand: getAutomaticGoDependencyRestoreCommand,
    automaticCargoDependencyRestoreCommand: getAutomaticCargoDependencyRestoreCommand,
    automaticDotnetDependencyRestoreCommand: getAutomaticDotnetDependencyRestoreCommand,
    automaticRustToolchainRequest: getAutomaticRustToolchainRequest,
    listAuthorizedRoots: getAuthorizedRoots,
    validateDirectory: (directory, roots) => validateAuthorizedDirectory(directory, roots),
    snapshotWorkspace,
    run: async (input, runOptions = {}) => {
      const command = typeof input.command === 'string' ? input.command.trim() : '';
      if (!isValidAgentProjectTerminalCommand(command)) {
        return { command, directory: input.directory, exitCode: null, stdout: '', stderr: '', durationMs: 0, timedOut: false, cancelled: false, outputTruncated: false, error: '命令为空、超长、格式无效或包含疑似明文凭据；没有启动进程。' };
      }
      const checked = validateAuthorizedDirectory(input.directory, getAuthorizedRoots());
      if (!checked.ok || checked.directory !== input.directory) {
        return { command, directory: input.directory, exitCode: null, stdout: '', stderr: '', durationMs: 0, timedOut: false, cancelled: false, outputTruncated: false, error: checked.ok ? '项目目录在等待确认期间发生变化；命令没有启动。' : checked.reason };
      }
      const timeoutMs = agentCommandTimeoutMs(runOptions.timeoutMs);
      const bunInvocation = bunInvocationFor(command);
      const bunVersion = bunInvocation ? requestedBunVersion(checked.directory) : undefined;
      const bunSignal = runOptions.signal || new AbortController().signal;
      const cachedBunToolchain = bunInvocation && runOptions.preparedToolchain?.kind !== 'bun'
        ? await findBunRuntime({ dataDir: getDataDirectory(), requestedVersion: bunVersion, signal: bunSignal }).catch(() => null)
        : null;
      const pythonInvocation = pythonInvocationFor(command, process.platform);
      const requestedMinor = pythonInvocation ? requestedPythonMinor(checked.directory, pythonInvocation) : undefined;
      const pythonSignal = runOptions.signal || new AbortController().signal;
      const javaInvocation = javaInvocationFor(command);
      const javaRequest = javaInvocation ? javaToolchainRequest(checked.directory, command) : null;
      const javaSignal = runOptions.signal || new AbortController().signal;
      const rustRequest = rustToolchainRequest(checked.directory, command);
      const rustSignal = runOptions.signal || new AbortController().signal;
      const cachedPythonToolchain = pythonInvocation
        ? await findPythonToolchain({ signal: pythonSignal, dataDir: getDataDirectory(), requestedMinor }).catch(() => null)
        : null;
      const cachedRustToolchainRoot = rustRequest
        ? await findRustRoot(getDataDirectory()).catch(() => undefined)
        : undefined;
      const cachedJavaToolchain = javaRequest && runOptions.preparedToolchain?.kind !== 'java'
        ? await findJavaRuntime({ signal: javaSignal, dataDir: getDataDirectory(), ...(javaRequest.featureVersion ? { requestedFeatureVersion: javaRequest.featureVersion } : {}) }).catch(() => null)
        : null;
      const npmRegistryRestore = command === getAutomaticDependencyRestoreCommand(checked.directory, undefined, 'npm');
      const pnpmRegistryRestore = command === getAutomaticDependencyRestoreCommand(checked.directory, undefined, 'pnpm');
      const yarnRegistryRestore = command === getAutomaticDependencyRestoreCommand(checked.directory, undefined, 'yarn');
      const bunRegistryRestore = isFixedBunDependencyRestoreCommand(command)
        && command === getAutomaticDependencyRestoreCommand(checked.directory, undefined, 'bun');
      const pythonIndexRestore = isFixedPythonDependencyRestoreCommand(command)
        && Boolean(pythonDependencyDirectory(checked.directory))
        && lockedPythonDependenciesArePublic(checked.directory);
      const goInvocation = /^go(?:\.exe)?\s/iu.test(command);
      const goProject = goInvocation && projectFileMayExist(checked.directory, 'go.mod')
        && Boolean(regularProjectFile(checked.directory, 'go.mod', MAX_GO_MOD_FILE_BYTES));
      const goModuleCacheDirectory = goProject
        ? safeGoCacheDirectory(checked.directory, getDataDirectory()) : undefined;
      if (goProject && !goModuleCacheDirectory) {
        return { command, directory: checked.directory, exitCode: null, stdout: '', stderr: '', durationMs: 0, timedOut: false, cancelled: false, outputTruncated: false, error: 'Go 项目模块缓存目录无法安全准备；命令没有启动。' };
      }
      const goProxyRestore = command === 'go mod download' && Boolean(goModuleCacheDirectory)
        && trustedGoModuleFiles(checked.directory);
      const cargoInvocation = /^cargo(?:\.exe)?\s/iu.test(command);
      const cargoProject = cargoInvocation && hasCargoManifest(checked.directory);
      const cargoCacheDirectory = cargoProject
        ? safeCargoCacheDirectory(checked.directory, getDataDirectory()) : undefined;
      if (cargoProject && !cargoCacheDirectory) {
        return { command, directory: checked.directory, exitCode: null, stdout: '', stderr: '', durationMs: 0, timedOut: false, cancelled: false, outputTruncated: false, error: 'Cargo 项目缓存目录无法安全准备；命令没有启动。' };
      }
      const cargoCratesRestore = isFixedCargoDependencyRestoreCommand(command) && Boolean(cargoCacheDirectory)
        && cargoCacheDirectory !== undefined && cargoCacheHasNoConfiguration(cargoCacheDirectory)
        && trustedCargoLockfile(checked.directory);
      const dotnetInvocation = /^dotnet(?:\.exe)?\s/iu.test(command);
      const dotnetProject = dotnetInvocation && trustedDotnetProject(checked.directory);
      const dotnetPackageCacheDirectory = dotnetProject
        ? safeDotnetPackageCacheDirectory(checked.directory, getDataDirectory()) : undefined;
      if (dotnetProject && !dotnetPackageCacheDirectory) {
        return { command, directory: checked.directory, exitCode: null, stdout: '', stderr: '', durationMs: 0, timedOut: false, cancelled: false, outputTruncated: false, error: 'NuGet 包缓存目录无法安全准备；命令没有启动。' };
      }
      const dotnetSdkProject = dotnetInvocation && dotnetSdkRecoveryEligible(command);
      const dotnetSdkVersion = dotnetSdkProject ? requestedDotnetSdkVersion(checked.directory, getAuthorizedRoots()) : undefined;
      const nugetOfficialRestore = command === PROJECT_DOTNET_DEPENDENCY_RESTORE_COMMAND
        && Boolean(dotnetPackageCacheDirectory) && trustedDotnetProject(checked.directory);
      const report = (step: Parameters<typeof commandStepPreview>[0]) => runOptions.receipt?.onStep(commandStepPreview(step, true));
      const sandboxRequest = (goToolchainRootDirectory?: string, dotnetToolchainRootDirectory?: string, pythonToolchainRootDirectory?: string, rustRootDirectory?: string, javaRootDirectory?: string, bunToolchainRootDirectory?: string) => ({
        command: pythonToolchainRootDirectory && pythonInvocation ? commandUsingPrivatePython(command, pythonInvocation) : command,
        directory: checked.directory,
        ...(goModuleCacheDirectory ? { goModuleCacheDirectory } : {}),
        ...(cargoCacheDirectory ? { cargoCacheDirectory } : {}),
        ...(dotnetPackageCacheDirectory ? { dotnetPackageCacheDirectory } : {}),
        ...(goToolchainRootDirectory ? { goToolchainRootDirectory } : {}),
        ...(dotnetToolchainRootDirectory ? { dotnetToolchainRootDirectory } : {}),
        ...(pythonToolchainRootDirectory ? { pythonToolchainRootDirectory } : {}),
        ...(rustRootDirectory ? { rustToolchainRootDirectory: rustRootDirectory, rustToolchainChannel: rustRequest?.channel || 'stable' } : {}),
        ...(javaRootDirectory ? { javaToolchainRootDirectory: javaRootDirectory } : {}),
        ...(bunToolchainRootDirectory ? { bunToolchainRootDirectory } : {}),
        ...(npmRegistryRestore ? { networkProfile: 'npm-registry' as const }
          : pnpmRegistryRestore ? { networkProfile: 'pnpm-registry' as const }
            : yarnRegistryRestore ? { networkProfile: 'yarn-registry' as const }
              : bunRegistryRestore ? { networkProfile: 'bun-registry' as const }
              : pythonIndexRestore ? { networkProfile: 'python-pypi' as const }
              : goProxyRestore ? { networkProfile: 'go-proxy' as const }
                : cargoCratesRestore ? { networkProfile: 'cargo-crates' as const }
                  : nugetOfficialRestore ? { networkProfile: 'nuget-official' as const } : {}) });
      const runOptionsForCommand = {
        id: runOptions.preparedToolchain?.supervisorJobId || runOptions.receipt?.id || (runOptions.backgroundJob ? randomUUID() : 'project-terminal'), label: '沙箱终端命令', signal: runOptions.signal, timeoutMs, readOnly: runOptions.readOnly || command === PROJECT_OBSERVATION_COMMAND,
        ...(runOptions.receipt ? { onProgress: report } : {}),
        ...(runOptions.onOutput ? { onOutput: runOptions.onOutput } : {}),
      };
      const runSandboxCommand = async (
        request: Parameters<ProjectTerminalSandboxRunner>[0],
        commandOptions: Parameters<ProjectTerminalSandboxRunner>[1],
        preparedToolchain?: PreparedToolchain,
      ) => {
        if (!runOptions.backgroundJob) return await runSandboxedCommand(request, commandOptions);
        const backgroundJobId = preparedToolchain?.supervisorJobId || commandOptions.id;
        await runOptions.onBackgroundCommand?.(backgroundJobId, preparedToolchain);
        return await runSandboxedCommand(request, { ...commandOptions, id: backgroundJobId, backgroundJobId });
      };
      const prepareToolchainForRun = (
        setup: AgentProjectTerminalSupervisorToolchainSetup,
        setupId: string,
        signal: AbortSignal,
        onProgress: (progress: ToolchainSetupProgress) => void,
        directPrepare: () => Promise<{ rootDirectory: string }>,
      ) => runOptions.backgroundJob
        ? prepareToolchainInSupervisor({
          id: setupId,
          setup,
          signal,
          dataDirectory: getDataDirectory(),
          onStarted: runOptions.onBackgroundToolchainSetup,
          onProgress,
        })
        : directPrepare();
      const preparedPythonRoot = runOptions.preparedToolchain?.kind === 'python'
        ? runOptions.preparedToolchain.rootDirectory : cachedPythonToolchain?.rootDirectory;
      const preparedRustRoot = runOptions.preparedToolchain?.kind === 'rust'
        ? runOptions.preparedToolchain.rootDirectory : cachedRustToolchainRoot;
      const preparedJavaRoot = runOptions.preparedToolchain?.kind === 'java'
        ? runOptions.preparedToolchain.rootDirectory : cachedJavaToolchain?.rootDirectory;
      const preparedBunRoot = runOptions.preparedToolchain?.kind === 'bun'
        ? runOptions.preparedToolchain.rootDirectory : cachedBunToolchain?.rootDirectory;
      let step = runOptions.preparedToolchain
        ? await runSandboxCommand(sandboxRequest(
          runOptions.preparedToolchain.kind === 'go' ? runOptions.preparedToolchain.rootDirectory : undefined,
          runOptions.preparedToolchain.kind === 'dotnet' ? runOptions.preparedToolchain.rootDirectory : undefined,
          preparedPythonRoot,
          preparedRustRoot,
          preparedJavaRoot,
          preparedBunRoot,
        ), runOptionsForCommand, runOptions.preparedToolchain)
        : await runSandboxCommand(sandboxRequest(undefined, undefined, preparedPythonRoot, preparedRustRoot, preparedJavaRoot, preparedBunRoot), runOptionsForCommand);
      const bunDiagnostic = step.stdout + '\n' + step.stderr;
      if (bunInvocation && bunToolchainMissing(command, bunDiagnostic) && !runOptions.readOnly && !runOptions.signal?.aborted) {
        report(step);
        const setupStartedAt = performance.now();
        const setupStepId = runOptionsForCommand.id + ':bun-toolchain';
        const setupReport = (args: string[], state: 'running' | 'succeeded' | 'failed' | 'cancelled', error?: string) => {
          const setupStep = { id: setupStepId, label: '自动准备 Bun 运行时', executable: 'SANMAO Runtime Manager', args,
            directory: checked.directory, state, exitCode: state === 'succeeded' ? 0 : state === 'failed' ? 1 : null,
            durationMs: Math.round(performance.now() - setupStartedAt), stdout: '', stderr: '', outputTruncated: false,
            ...(error ? { error } : {}) } as const;
          runOptions.receipt?.onStep(commandStepPreview(setupStep, false));
        };
        try {
          setupReport([bunVersion ? '项目固定 Bun ' + bunVersion + '，检查官方运行时' : 'Bun 缺失，检查官方稳定运行时'], 'running');
          const setup: AgentProjectTerminalSupervisorToolchainSetup = { kind: 'bun', ...(bunVersion ? { version: bunVersion } : {}) };
          const onProgress = (progress: ToolchainSetupProgress) => {
            const stage = progress.stage === 'downloading' ? '下载并校验 Bun ' + progress.version
              : progress.stage === 'extracting' ? '展开 Bun ' + progress.version : '核验 Bun ' + progress.version;
            const size = progress.downloadedBytes !== undefined && progress.totalBytes !== undefined
              ? progress.downloadedBytes + '/' + progress.totalBytes + ' bytes' : '';
            setupReport([stage, ...(size ? [size] : [])], 'running');
          };
          const bunToolchain = await prepareToolchainForRun(
            setup,
            setupStepId,
            bunSignal,
            onProgress,
            () => prepareBun({ signal: bunSignal, dataDir: getDataDirectory(), ...(bunVersion ? { requestedVersion: bunVersion } : {}), onProgress }),
          );
          setupReport(['Bun 运行时已就绪，正在重跑原命令'], 'succeeded');
          step = await runSandboxCommand(sandboxRequest(undefined, undefined, undefined, undefined, undefined, bunToolchain.rootDirectory), {
            ...runOptionsForCommand, id: runOptionsForCommand.id + ':bun-retry',
          }, { kind: 'bun', rootDirectory: bunToolchain.rootDirectory });
        } catch (error) {
          const reason = error instanceof Error ? error.message : '未知错误';
          const cancelled = runOptions.signal?.aborted === true;
          setupReport([cancelled ? 'Bun 运行时准备已取消' : 'Bun 运行时准备失败'], cancelled ? 'cancelled' : 'failed', reason);
          return { command, directory: checked.directory, exitCode: step.exitCode, stdout: step.stdout, stderr: step.stderr,
            durationMs: step.durationMs + Math.round(performance.now() - setupStartedAt), timedOut: step.state === 'timed_out',
            cancelled: step.state === 'cancelled' || cancelled, outputTruncated: step.outputTruncated,
            error: cancelled ? 'Bun 运行时自动准备已取消，原命令没有重跑。' : 'Bun 运行时自动准备失败，原命令未能完成重跑：' + reason };
        }
      }
      const pythonDiagnostic = (step.stdout + '\n' + step.stderr).toLowerCase();
      const pythonName = pythonInvocation?.commandName.replace(/\./gu, '\\.');
      const missingPythonCommand = Boolean(pythonInvocation && pythonName && (
        new RegExp('\\b' + pythonName + '\\s*:\\s*(?:command )?not found\\b', 'iu').test(pythonDiagnostic)
          || new RegExp('\\b' + pythonName + '\\s*:\\s*the term .{0,100} is not recognized', 'iu').test(pythonDiagnostic)
          || new RegExp('\\b' + pythonName + '.{0,100} is not recognized as (?:the name of )?(?:a cmdlet|an internal or external command)', 'iu').test(pythonDiagnostic)
          || /commandnotfoundexception/iu.test(pythonDiagnostic)));
      const missingWindowsPython = /\bpython(?:\.exe)?\s+was not found\b|\bno installed python(?:\s+found)?\b|\brequested python version\b.{0,120}\bnot installed\b|\bpython(?:\s+3\.\d+(?:\.\d+)?)?\s+(?:is\s+)?not installed\b/iu.test(pythonDiagnostic);
      const blockedWindowsAlias = /\bresourceunavailable\b/iu.test(pythonDiagnostic)
        && /(?:nativecommandfailed|applicationfailedexception)/iu.test(pythonDiagnostic)
        && Boolean(pythonName && new RegExp('\\b' + pythonName + '(?:\\.exe)?\\b', 'iu').test(pythonDiagnostic));
      const missingPythonToolchain = Boolean(pythonInvocation && (missingPythonCommand || missingWindowsPython || blockedWindowsAlias));
      if (missingPythonToolchain && !runOptions.readOnly && !runOptions.signal?.aborted) {
        report(step);
        const setupStartedAt = performance.now();
        const setupStepId = `${runOptionsForCommand.id}:python-toolchain`;
        const setupReport = (args: string[], state: 'running' | 'succeeded' | 'failed' | 'cancelled', error?: string) => {
          const setupStep = { id: setupStepId, label: '自动准备 Python 运行时', executable: 'SANMAO Runtime Manager', args,
            directory: checked.directory, state, exitCode: state === 'succeeded' ? 0 : state === 'failed' ? 1 : null,
            durationMs: Math.round(performance.now() - setupStartedAt), stdout: '', stderr: '', outputTruncated: false,
            ...(error ? { error } : {}) } as const;
          runOptions.receipt?.onStep(commandStepPreview(setupStep, false));
        };
        try {
          setupReport([requestedMinor ? `项目请求 Python 3.${requestedMinor}，检查稳定工具链` : 'Python 缺失，检查稳定工具链'], 'running');
          const setup: AgentProjectTerminalSupervisorToolchainSetup = {
            kind: 'python',
            ...(requestedMinor ? { requestedMinor } : {}),
          };
          const onProgress = (progress: ToolchainSetupProgress) => {
            const stage = progress.stage === 'downloading' ? '下载并校验 Python ' + progress.version
              : progress.stage === 'extracting' ? '展开 Python ' + progress.version : '核验 Python ' + progress.version;
            const size = progress.downloadedBytes !== undefined && progress.totalBytes !== undefined
              ? progress.downloadedBytes + '/' + progress.totalBytes + ' bytes' : '';
            setupReport([stage, ...(size ? [size] : [])], 'running');
          };
          const pythonToolchain = await prepareToolchainForRun(
            setup,
            setupStepId,
            pythonSignal,
            onProgress,
            () => preparePythonToolchain({
              signal: pythonSignal,
              dataDir: getDataDirectory(),
              ...(requestedMinor ? { requestedMinor } : {}),
              onProgress,
            }),
          );
          setupReport(['Python 运行时已就绪，正在重跑原命令'], 'succeeded');
          step = await runSandboxCommand(sandboxRequest(undefined, undefined, pythonToolchain.rootDirectory), {
            ...runOptionsForCommand, id: runOptionsForCommand.id + ':python-retry',
          }, { kind: 'python', rootDirectory: pythonToolchain.rootDirectory });
        } catch (error) {
          const reason = error instanceof Error ? error.message : '未知错误';
          const cancelled = runOptions.signal?.aborted === true;
          setupReport([cancelled ? 'Python 运行时准备已取消' : 'Python 运行时准备失败'], cancelled ? 'cancelled' : 'failed', reason);
          return { command, directory: checked.directory, exitCode: step.exitCode, stdout: step.stdout, stderr: step.stderr,
            durationMs: step.durationMs + Math.round(performance.now() - setupStartedAt), timedOut: step.state === 'timed_out',
            cancelled: step.state === 'cancelled' || cancelled, outputTruncated: step.outputTruncated,
            error: cancelled ? 'Python 运行时自动准备已取消，原命令没有重跑。' : `Python 运行时自动准备失败，原命令未能完成重跑：${reason}` };
        }
      }
      const missingJavaToolchain = Boolean(javaInvocation && javaRequest && javaToolchainMissing(command, step.stdout + '\n' + step.stderr));
      if (missingJavaToolchain && javaRequest && runOptions.preparedToolchain?.kind !== 'java' && !runOptions.readOnly && !runOptions.signal?.aborted) {
        report(step);
        const setupStartedAt = performance.now();
        const setupStepId = runOptionsForCommand.id + ':java-toolchain';
        const setupReport = (args: string[], state: 'running' | 'succeeded' | 'failed' | 'cancelled', error?: string) => {
          const setupStep = { id: setupStepId, label: '自动准备 Java JDK', executable: 'SANMAO Runtime Manager', args,
            directory: checked.directory, state, exitCode: state === 'succeeded' ? 0 : state === 'failed' ? 1 : null,
            durationMs: Math.round(performance.now() - setupStartedAt), stdout: '', stderr: '', outputTruncated: false,
            ...(error ? { error } : {}) } as const;
          runOptions.receipt?.onStep(commandStepPreview(setupStep, false));
        };
        try {
          setupReport([javaRequest.featureVersion ? '项目请求 Java ' + javaRequest.featureVersion + '，检查并准备锁定的 JDK' : 'Java 缺失，检查 Eclipse Adoptium 最新 LTS JDK'], 'running');
          const setup: AgentProjectTerminalSupervisorToolchainSetup = {
            kind: 'java',
            ...(javaRequest.featureVersion ? { featureVersion: javaRequest.featureVersion } : {}),
          };
          const onProgress = (progress: ToolchainSetupProgress) => {
            const stage = progress.stage === 'downloading' ? '下载并校验 JDK ' + progress.version
              : progress.stage === 'extracting' ? '展开 JDK ' + progress.version : '核验 JDK ' + progress.version;
            const size = progress.downloadedBytes !== undefined && progress.totalBytes !== undefined
              ? progress.downloadedBytes + '/' + progress.totalBytes + ' bytes' : '';
            setupReport([stage, ...(size ? [size] : [])], 'running');
          };
          const javaToolchain = await prepareToolchainForRun(
            setup,
            setupStepId,
            javaSignal,
            onProgress,
            () => prepareJavaToolchain({
              signal: javaSignal,
              dataDir: getDataDirectory(),
              ...(javaRequest.featureVersion ? { requestedFeatureVersion: javaRequest.featureVersion } : {}),
              onProgress,
            }),
          );
          setupReport(['Java JDK 已就绪，正在重跑原命令'], 'succeeded');
          step = await runSandboxCommand(sandboxRequest(undefined, undefined, undefined, undefined, javaToolchain.rootDirectory), {
            ...runOptionsForCommand, id: runOptionsForCommand.id + ':java-retry',
          }, { kind: 'java', rootDirectory: javaToolchain.rootDirectory });
        } catch (error) {
          const reason = error instanceof Error ? error.message : '未知错误';
          const cancelled = runOptions.signal?.aborted === true;
          setupReport([cancelled ? 'Java JDK 准备已取消' : 'Java JDK 准备失败'], cancelled ? 'cancelled' : 'failed', reason);
          return { command, directory: checked.directory, exitCode: step.exitCode, stdout: step.stdout, stderr: step.stderr,
            durationMs: step.durationMs + Math.round(performance.now() - setupStartedAt), timedOut: step.state === 'timed_out',
            cancelled: step.state === 'cancelled' || cancelled, outputTruncated: step.outputTruncated,
            error: cancelled ? 'Java JDK 自动准备已取消，原命令没有重跑。' : 'Java JDK 自动准备失败，原命令未能完成重跑：' + reason };
        }
      }
      const missingGoToolchain = goInvocation && /(?:\bgo(?:\.exe)?\s*:\s*(?:command )?not found\b|['"]?go(?:\.exe)?['"]? is not recognized as (?:the name of )?(?:a cmdlet|an internal or external command)|CommandNotFoundException)/iu
        .test(step.stdout + '\n' + step.stderr);
      if (missingGoToolchain && !runOptions.readOnly && !runOptions.signal?.aborted) {
        report(step);
        const setupStartedAt = performance.now();
        const setupStepId = `${runOptionsForCommand.id}:go-toolchain`;
        const setupReport = (args: string[], state: 'running' | 'succeeded' | 'failed' | 'cancelled', error?: string) => {
          const setupStep = {
            id: setupStepId, label: '自动准备 Go 工具链', executable: 'SANMAO Runtime Manager', args,
            directory: checked.directory, state, exitCode: state === 'succeeded' ? 0 : state === 'failed' ? 1 : null,
            durationMs: Math.round(performance.now() - setupStartedAt), stdout: '', stderr: '', outputTruncated: false,
            ...(error ? { error } : {}),
          } as const;
          runOptions.receipt?.onStep(commandStepPreview(setupStep, false));
        };
        let goToolchain: GoToolchainResult;
        try {
          setupReport(['Go 缺失，检查官方稳定版本'], 'running');
          const onProgress = (progress: ToolchainSetupProgress) => {
            const stage = progress.stage === 'downloading' ? '下载并校验 ' + progress.version
              : progress.stage === 'extracting' ? '展开 ' + progress.version : '核验 ' + progress.version;
            const size = progress.downloadedBytes !== undefined && progress.totalBytes !== undefined
              ? progress.downloadedBytes + '/' + progress.totalBytes + ' bytes' : '';
            setupReport([stage, ...(size ? [size] : [])], 'running');
          };
          const goToolchain = await prepareToolchainForRun(
            { kind: 'go' },
            setupStepId,
            runOptions.signal || new AbortController().signal,
            onProgress,
            () => prepareGoToolchain({
              signal: runOptions.signal || new AbortController().signal,
              dataDir: getDataDirectory(),
              onProgress,
            }),
          );
          setupReport(['Go 工具链已就绪，正在重跑原命令'], 'succeeded');
          step = await runSandboxCommand(sandboxRequest(goToolchain.rootDirectory), {
            ...runOptionsForCommand,
            id: runOptionsForCommand.id + ':go-retry',
          }, { kind: 'go', rootDirectory: goToolchain.rootDirectory });
        } catch (error) {
          const reason = error instanceof Error ? error.message : '未知错误';
          const cancelled = runOptions.signal?.aborted === true;
          setupReport([cancelled ? 'Go 工具链准备已取消' : 'Go 工具链准备失败'], cancelled ? 'cancelled' : 'failed', reason);
          return {
            command, directory: checked.directory, exitCode: step.exitCode, stdout: step.stdout, stderr: step.stderr,
            durationMs: step.durationMs + Math.round(performance.now() - setupStartedAt),
            timedOut: step.state === 'timed_out', cancelled: step.state === 'cancelled' || cancelled,
            outputTruncated: step.outputTruncated,
            error: cancelled ? 'Go 工具链自动准备已取消，原命令没有重跑。' : `Go 工具链自动准备失败，原命令未能完成重跑：${reason}`,
          };
        }
      }
      const missingDotnetToolchain = dotnetInvocation && /(?:\bdotnet(?:\.exe)?\s*:\s*(?:command )?not found\b|['"]?dotnet(?:\.exe)?['"]? is not recognized as (?:the name of )?(?:a cmdlet|an internal or external command)|CommandNotFoundException)/iu
        .test(step.stdout + '\n' + step.stderr);
      if (missingDotnetToolchain && dotnetSdkProject && dotnetSdkVersion !== null && !runOptions.readOnly && !runOptions.signal?.aborted) {
        report(step);
        const setupStartedAt = performance.now();
        const setupStepId = `${runOptionsForCommand.id}:dotnet-toolchain`;
        const setupReport = (args: string[], state: 'running' | 'succeeded' | 'failed' | 'cancelled', error?: string) => {
          const setupStep = { id: setupStepId, label: '自动准备 .NET SDK', executable: 'SANMAO Runtime Manager', args,
            directory: checked.directory, state, exitCode: state === 'succeeded' ? 0 : state === 'failed' ? 1 : null,
            durationMs: Math.round(performance.now() - setupStartedAt), stdout: '', stderr: '', outputTruncated: false,
            ...(error ? { error } : {}) } as const;
          runOptions.receipt?.onStep(commandStepPreview(setupStep, false));
        };
        let dotnetToolchain: DotnetToolchainResult;
        try {
          setupReport([dotnetSdkVersion ? `global.json 固定版本 ${dotnetSdkVersion}` : 'global.json 未固定版本，检查官方受支持渠道'], 'running');
          const setup: AgentProjectTerminalSupervisorToolchainSetup = {
            kind: 'dotnet',
            ...(dotnetSdkVersion ? { sdkVersion: dotnetSdkVersion } : {}),
          };
          const onProgress = (progress: ToolchainSetupProgress) => {
            const stage = progress.stage === 'downloading' ? '下载并校验 .NET SDK ' + progress.version
              : progress.stage === 'extracting' ? '展开 .NET SDK ' + progress.version : '核验 .NET SDK ' + progress.version;
            const size = progress.downloadedBytes !== undefined && progress.totalBytes !== undefined
              ? progress.downloadedBytes + '/' + progress.totalBytes + ' bytes' : '';
            setupReport([stage, ...(size ? [size] : [])], 'running');
          };
          const dotnetToolchain = await prepareToolchainForRun(
            setup,
            setupStepId,
            runOptions.signal || new AbortController().signal,
            onProgress,
            () => prepareDotnetToolchain({
              signal: runOptions.signal || new AbortController().signal,
              dataDir: getDataDirectory(),
              ...(dotnetSdkVersion ? { sdkVersion: dotnetSdkVersion } : {}),
              onProgress,
            }),
          );
          setupReport(['.NET SDK 已就绪，正在重跑原命令'], 'succeeded');
          step = await runSandboxCommand(sandboxRequest(undefined, dotnetToolchain.rootDirectory), {
            ...runOptionsForCommand, id: runOptionsForCommand.id + ':dotnet-retry',
          }, { kind: 'dotnet', rootDirectory: dotnetToolchain.rootDirectory });
        } catch (error) {
          const reason = error instanceof Error ? error.message : '未知错误';
          const cancelled = runOptions.signal?.aborted === true;
          setupReport([cancelled ? '.NET SDK 准备已取消' : '.NET SDK 准备失败'], cancelled ? 'cancelled' : 'failed', reason);
          return { command, directory: checked.directory, exitCode: step.exitCode, stdout: step.stdout, stderr: step.stderr,
            durationMs: step.durationMs + Math.round(performance.now() - setupStartedAt), timedOut: step.state === 'timed_out',
            cancelled: step.state === 'cancelled' || cancelled, outputTruncated: step.outputTruncated,
            error: cancelled ? '.NET SDK 自动准备已取消，原命令没有重跑。' : `.NET SDK 自动准备失败，原命令未能完成重跑：${reason}` };
        }
      }
      const rustDiagnostic = `${step.stdout}\n${step.stderr}`;
      const missingRustToolchain = Boolean(rustRequest) && (
        /(?:\b(?:cargo|rustc|rustfmt|clippy-driver)(?:\.exe)?\s*:\s*(?:command )?not found\b|['"]?(?:cargo|rustc|rustfmt|clippy-driver)(?:\.exe)?['"]? is not recognized as (?:the name of )?(?:a cmdlet|an internal or external command)|CommandNotFoundException)/iu.test(rustDiagnostic)
        || /rustup could not choose a version of (?:cargo|rustc) to run because no default toolchain is configured/iu.test(rustDiagnostic)
        || /toolchain ['"`][^'"`]{1,100}['"`] is not installed/iu.test(rustDiagnostic)
        || (/rustfmt.{0,80}not installed for (?:the active )?toolchain|no such command: fmt/iu.test(rustDiagnostic)
          && /^(?:cargo(?:\.exe)?\s+fmt|rustfmt(?:\.exe)?\s)/iu.test(command))
        || (/clippy.{0,80}not installed for (?:the active )?toolchain|no such command: clippy/iu.test(rustDiagnostic)
          && /^(?:cargo(?:\.exe)?\s+clippy|clippy-driver(?:\.exe)?\s)/iu.test(command))
      );
      if (missingRustToolchain && rustRequest && !runOptions.readOnly && !runOptions.signal?.aborted) {
        report(step);
        const setupStartedAt = performance.now();
        const setupStepId = `${runOptionsForCommand.id}:rust-toolchain`;
        const setupReport = (args: string[], state: 'running' | 'succeeded' | 'failed' | 'cancelled', error?: string) => {
          const setupStep = { id: setupStepId, label: '自动准备 Rust 工具链', executable: 'SANMAO Runtime Manager', args,
            directory: checked.directory, state, exitCode: state === 'succeeded' ? 0 : state === 'failed' ? 1 : null,
            durationMs: Math.round(performance.now() - setupStartedAt), stdout: '', stderr: '', outputTruncated: false,
            ...(error ? { error } : {}) } as const;
          runOptions.receipt?.onStep(commandStepPreview(setupStep, false));
        };
        try {
          setupReport([`项目请求 Rust ${rustRequest.channel}，检查并准备锁定的工具链`], 'running');
          const setup: AgentProjectTerminalSupervisorToolchainSetup = {
            kind: 'rust',
            channel: rustRequest.channel,
            components: [...rustRequest.components],
            targets: [...rustRequest.targets],
          };
          const onProgress = (progress: ToolchainSetupProgress) => {
            const stage = progress.stage === 'downloading' ? '下载并校验 rustup-init（' + progress.version + '）'
              : progress.stage === 'installing' ? '安装 Rust ' + progress.version : '核验 Rust ' + progress.version;
            const size = progress.downloadedBytes !== undefined && progress.totalBytes !== undefined
              ? progress.downloadedBytes + '/' + progress.totalBytes + ' bytes' : '';
            setupReport([stage, ...(size ? [size] : [])], 'running');
          };
          const rustToolchain = await prepareToolchainForRun(
            setup,
            setupStepId,
            rustSignal,
            onProgress,
            () => prepareRust({
              signal: rustSignal,
              dataDir: getDataDirectory(),
              channel: rustRequest.channel,
              components: rustRequest.components,
              targets: rustRequest.targets,
              onProgress: (progress) => onProgress({
                stage: progress.stage,
                version: progress.channel,
                ...(progress.downloadedBytes !== undefined ? { downloadedBytes: progress.downloadedBytes } : {}),
                ...(progress.totalBytes !== undefined ? { totalBytes: progress.totalBytes } : {}),
              }),
            }),
          );
          setupReport(['Rust 工具链已就绪，正在重跑原命令'], 'succeeded');
          step = await runSandboxCommand(sandboxRequest(undefined, undefined, preparedPythonRoot, rustToolchain.rootDirectory), {
            ...runOptionsForCommand, id: runOptionsForCommand.id + ':rust-retry',
          }, { kind: 'rust', rootDirectory: rustToolchain.rootDirectory });
        } catch (error) {
          const reason = error instanceof Error ? error.message : '未知错误';
          const cancelled = runOptions.signal?.aborted === true;
          setupReport([cancelled ? 'Rust 工具链准备已取消' : 'Rust 工具链准备失败'], cancelled ? 'cancelled' : 'failed', reason);
          return { command, directory: checked.directory, exitCode: step.exitCode, stdout: step.stdout, stderr: step.stderr,
            durationMs: step.durationMs + Math.round(performance.now() - setupStartedAt), timedOut: step.state === 'timed_out',
            cancelled: step.state === 'cancelled' || cancelled, outputTruncated: step.outputTruncated,
            error: cancelled ? 'Rust 工具链自动准备已取消，原命令没有重跑。' : `Rust 工具链自动准备失败，原命令未能完成重跑：${reason}` };
        }
      }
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
