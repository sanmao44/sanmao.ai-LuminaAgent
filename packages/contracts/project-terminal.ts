import type { AgentCommandReceipt, AgentCommandStep, AgentCommandStepListener } from './local-command';
import type { AgentProjectCommandSelection } from './project-command';

export const AGENT_PROJECT_TERMINAL_COMMAND_MAX_LENGTH = 2_048;
export const AGENT_PROJECT_TERMINAL_EXIT_NONZERO = 'PROJECT_TERMINAL_EXIT_NONZERO';
const NPM_RESTORE_OPTIONS = 'ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org/';
const PNPM_RESTORE_OPTIONS = ' -- pnpm install --frozen-lockfile --ignore-workspace --ignore-scripts --ignore-pnpmfile --registry=https://registry.npmjs.org/';
// Keep the fixed bootstrap payload as data so Contracts has no runtime dependencies.
const YARN_BOOTSTRAP_SCRIPT_BASE64 = 'Y29uc3QgZnM9cmVxdWlyZSgibm9kZTpmcyIpLHA9cmVxdWlyZSgibm9kZTpwYXRoIiksY3A9cmVxdWlyZSgibm9kZTpjaGlsZF9wcm9jZXNzIik7Y29uc3QgYmluPXByb2Nlc3MuZW52LlBBVEguc3BsaXQocC5kZWxpbWl0ZXIpLm1hcCh4PT5wLnJlc29sdmUoeCwiLi4iLCJjb3JlcGFjayIsImRpc3QiLCJjb3JlcGFjay5qcyIpKS5maW5kKHg9PmZzLmV4aXN0c1N5bmMoeCkpO2lmKCFiaW4pdGhyb3cgRXJyb3IoIlBpbm5lZCBDb3JlcGFjayBlbnRyeXBvaW50IHVuYXZhaWxhYmxlIik7Y29uc3Qgdj1wcm9jZXNzLmFyZ3ZbMV0sY2xhc3NpYz0vXnlhcm5AMVwuL3UudGVzdCh2KSxhcmdzPWNsYXNzaWM/W3YsImluc3RhbGwiLCItLWZyb3plbi1sb2NrZmlsZSIsIi0taWdub3JlLXNjcmlwdHMiLCItLW5vbi1pbnRlcmFjdGl2ZSIsIi0tcmVnaXN0cnk9aHR0cHM6Ly9yZWdpc3RyeS5ucG1qcy5vcmciLCItLWNhY2hlLWZvbGRlcj0iK3Byb2Nlc3MuZW52LllBUk5fQ0FDSEVfRk9MREVSXTpbdiwiaW5zdGFsbCIsIi0taW1tdXRhYmxlIiwiLS1tb2RlPXNraXAtYnVpbGQiXTtjb25zdCByPWNwLnNwYXduU3luYyhwcm9jZXNzLmV4ZWNQYXRoLFtiaW4sLi4uYXJnc10se3N0ZGlvOiJpbmhlcml0In0pO3Byb2Nlc3MuZXhpdENvZGU9ci5zdGF0dXM/PzE7';
const COREPACK_VERSION = '0.37.0';
export const PROJECT_PYTHON_PIP_RESTORE_OPTIONS = '-m pip install --require-hashes --only-binary=:all: --upgrade --no-input --disable-pip-version-check --index-url=https://pypi.org/simple/ -r requirements.txt';
export const PROJECT_PYTHON_DEPENDENCY_DIRECTORY = '.sanmao-agent-python-deps';
export const PROJECT_CARGO_DEPENDENCY_RESTORE_COMMAND = 'cargo fetch --locked';
export const PROJECT_DOTNET_DEPENDENCY_RESTORE_COMMAND = 'dotnet restore --locked-mode --source https://api.nuget.org/v3/index.json';

export function isFixedCargoDependencyRestoreCommand(command: unknown): command is string {
  return command === PROJECT_CARGO_DEPENDENCY_RESTORE_COMMAND;
}

export function isFixedDotnetDependencyRestoreCommand(command: unknown): command is string {
  return command === PROJECT_DOTNET_DEPENDENCY_RESTORE_COMMAND;
}
export const PROJECT_NPM_DEPENDENCY_RESTORE_COMMAND = {
  posix: `npm ${NPM_RESTORE_OPTIONS}`,
  windows: `npm.cmd ${NPM_RESTORE_OPTIONS}`,
} as const;
export const PROJECT_PNPM_DEPENDENCY_RESTORE_COMMAND_PREFIX = {
  posix: 'npm exec --yes --ignore-scripts --package=pnpm@',
  windows: 'npm.cmd exec --yes --ignore-scripts --package=pnpm@',
} as const;
export const PROJECT_YARN_DEPENDENCY_RESTORE_COMMAND_PREFIX = {
  posix: `npm exec --yes --ignore-scripts --package=corepack@${COREPACK_VERSION} -- node -e `,
  windows: `npm.cmd exec --yes --ignore-scripts --package=corepack@${COREPACK_VERSION} -- node -e `,
} as const;

export function projectPnpmDependencyRestoreCommand(version: string, platform: NodeJS.Platform) {
  if (!/^\d{1,8}\.\d{1,8}\.\d{1,8}$/u.test(version)) return undefined;
  const prefix = platform === 'win32'
    ? PROJECT_PNPM_DEPENDENCY_RESTORE_COMMAND_PREFIX.windows
    : PROJECT_PNPM_DEPENDENCY_RESTORE_COMMAND_PREFIX.posix;
  return `${prefix}${version}${PNPM_RESTORE_OPTIONS}`;
}

export function isFixedPnpmDependencyRestoreCommand(command: unknown): command is string {
  return typeof command === 'string'
    && /^npm(?:\.cmd|\.exe)? exec --yes --ignore-scripts --package=pnpm@\d{1,8}\.\d{1,8}\.\d{1,8} -- pnpm install --frozen-lockfile --ignore-workspace --ignore-scripts --ignore-pnpmfile --registry=https:\/\/registry\.npmjs\.org\/$/iu.test(command);
}

export function projectYarnDependencyRestoreCommand(version: string, platform: NodeJS.Platform) {
  if (!/^\d{1,8}\.\d{1,8}\.\d{1,8}\+sha(?:224\.[a-f0-9]{56}|512\.[a-f0-9]{128})$/iu.test(version)) return undefined;
  const prefix = platform === 'win32'
    ? PROJECT_YARN_DEPENDENCY_RESTORE_COMMAND_PREFIX.windows
    : PROJECT_YARN_DEPENDENCY_RESTORE_COMMAND_PREFIX.posix;
  return `${prefix}"eval(Buffer.from('${YARN_BOOTSTRAP_SCRIPT_BASE64}','base64').toString())" yarn@${version}`;
}

export function isFixedYarnDependencyRestoreCommand(command: unknown): command is string {
  if (typeof command !== 'string') return false;
  const match = /^npm(?:\.cmd|\.exe)? exec --yes --ignore-scripts --package=corepack@0\.37\.0 -- node -e "eval\(Buffer\.from\('([A-Za-z0-9+/=]+)','base64'\)\.toString\(\)\)" yarn@(\d{1,8}\.\d{1,8}\.\d{1,8}(?:\+sha(?:224\.[a-f0-9]{56}|512\.[a-f0-9]{128}))?)$/iu.exec(command);
  if (!match) return false;
  if (match[1] !== YARN_BOOTSTRAP_SCRIPT_BASE64) return false;
  return [projectYarnDependencyRestoreCommand(match[2], 'win32'), projectYarnDependencyRestoreCommand(match[2], 'linux')]
    .includes(command);
}

/** A compact, machine-readable diagnosis for a confirmed project command failure. */
export type AgentProjectFailureKind =
  | 'missing_dependency'
  | 'missing_executable'
  | 'syntax_error'
  | 'type_error'
  | 'test_failure'
  | 'permission_failure'
  | 'environment_failure'
  | 'unknown';

export type AgentProjectDependencyRuntime = 'node' | 'python' | 'go' | 'cargo' | 'dotnet' | 'unknown';
export type AgentProjectPackageManager = 'npm' | 'pnpm' | 'yarn';

/** A deliberately small Rustup configuration supported by automatic recovery. */
export type AgentRustToolchainRequest = { channel: string; components: string[]; targets: string[] };

export type AgentProjectRepairTarget = { path: string; line: number; column: number };

/** A narrow projection of successful reads. Never include raw shell output, script bodies or arbitrary names. */
export type ProjectToolAvailability = Partial<Record<'ffmpeg' | 'ffprobe' | 'pandoc' | 'soffice', boolean>>;

export type ProjectTerminalObservation = {
  markers?: string[];
  scripts?: string[];
  version?: string;
  tests?: { total: number; passed: number; failed: number };
  tools?: ProjectToolAvailability;
};

/** Explicit shell text is subject to the selected project policy. */
export type AgentProjectTerminalRequest = { command: string; directory: string };
export type AgentProjectTerminalResult = {
  command: string;
  directory: string;
  /** True only after the OS sandbox acknowledged a process. */
  started?: boolean;
  /** Set only when the adapter can prove this attempt did not start a child process. */
  sandboxProcessNotStarted?: true;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  cancelled: boolean;
  outputTruncated: boolean;
  errorCode?: string;
  error?: string;
};

export type AgentProjectTerminalJobOutputChannel = 'stdout' | 'stderr';
export type AgentProjectTerminalJobOutputAppendOptions = {
  channel?: AgentProjectTerminalJobOutputChannel;
  gapBefore?: true;
};
export type AgentProjectTerminalJobOutputChunk = {
  at: number;
  text: string;
} & AgentProjectTerminalJobOutputAppendOptions;
export type AgentProjectTerminalJobOutputRead = {
  chunks: AgentProjectTerminalJobOutputChunk[];
  next: number;
  lossy: boolean;
};
export type AgentProjectTerminalOutputListener = (
  channel: AgentProjectTerminalJobOutputChannel,
  text: string,
) => void;

export type AgentProjectTerminalJobState = 'starting' | 'running' | 'cancelling' | 'succeeded' | 'failed' | 'timed_out' | 'cancelled' | 'unknown';
export type AgentProjectTerminalJobSnapshot = {
  id: string;
  command: string;
  directory: string;
  state: AgentProjectTerminalJobState;
  version: number;
  createdAt: number;
  updatedAt: number;
  /** Whether the job record and its bounded output have reached the durable TaskRepository. */
  durable?: boolean;
  /** The AgentRun has detached after checking a concrete readiness marker in this job's output. */
  detached?: boolean;
  step?: AgentCommandStep;
  /** Private in-process receipt. Tool capabilities must sanitize it before returning it to a model. */
  result?: AgentProjectTerminalResult;
  error?: string;
};

/** Owner-scoped background jobs that continue while the model waits on other work. */
export interface AgentProjectTerminalJobsPort {
  /** Hydrate persisted task history and reconcile process handles lost on restart. */
  ready(): Promise<void>;
  start(input: {
    owner: string;
    command: string;
    directory: string;
    terminal: AgentProjectTerminalPort;
    /** Stable per-tool-call key; a retried AgentRun returns the existing job instead of rerunning it. */
    executionKey?: string;
    readOnly?: boolean;
    stopSignal?: AbortSignal;
    onStep?: AgentCommandStepListener;
  }): Promise<AgentProjectTerminalJobSnapshot>;
  list(input: { owner: string; directory: string; terminal?: AgentProjectTerminalPort }): Promise<AgentProjectTerminalJobSnapshot[]>;
  read(input: { owner: string; jobId: string; directory: string; terminal?: AgentProjectTerminalPort }): Promise<AgentProjectTerminalJobSnapshot | null>;
  wait(input: {
    owner: string;
    jobId: string;
    directory: string;
    afterVersion: number;
    timeoutMs: number;
    signal?: AbortSignal;
    terminal?: AgentProjectTerminalPort;
  }): Promise<AgentProjectTerminalJobSnapshot | null>;
  /** Detach only a running service after its readiness evidence is found in the retained output. */
  detach(input: {
    owner: string;
    jobId: string;
    directory: string;
    readinessEvidence: string;
  }): Promise<AgentProjectTerminalJobSnapshot | null>;
  readOutput(input: {
    owner: string;
    jobId: string;
    directory: string;
    from: number;
  }): Promise<AgentProjectTerminalJobOutputRead | null>;
  cancel(input: { owner: string; jobId: string; directory: string }): Promise<AgentProjectTerminalJobSnapshot | null>;
}

/** Private, bounded file fingerprints for comparing one authorized project across an AgentRun. */
export type AgentProjectWorkspaceSnapshot = {
  version: 1;
  directoryKey: string;
  complete: boolean;
  files: Array<{ path: string; digest: string; size: number }>;
};

/** Ephemeral bounded text for the live run's reviewer. Never save this in a run record or send it to a model. */
export type AgentProjectWorkspaceReviewSnapshot = {
  snapshot: AgentProjectWorkspaceSnapshot;
  contents: Array<{ path: string; content: string }>;
  contentsTruncated: boolean;
};

export const AGENT_PROJECT_WORKSPACE_SENSITIVE_PATH_PART_SOURCE = String.raw`^(?:\.env(?:\..*)?|\.npmrc|\.pypirc|\.netrc|\.htpasswd|credentials?(?:\..*)?|.*(?:credential|secret).*|id_(?:rsa|ed25519)(?:\.pub)?|.*\.(?:pem|p12|pfx|key))$`;
const sensitiveWorkspacePathPart = new RegExp(AGENT_PROJECT_WORKSPACE_SENSITIVE_PATH_PART_SOURCE, 'iu');

export function isSensitiveAgentProjectWorkspacePath(value: string) {
  return value.replace(/\\/gu, '/').split('/').some((part) => sensitiveWorkspacePathPart.test(part));
}

export const AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_FILES = 3_000;
export const AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_ENTRIES = 8_192;
export const AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_FILE_BYTES = 1024 * 1024;
export const AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_TOTAL_BYTES = 64 * 1024 * 1024;
export const AGENT_PROJECT_WORKSPACE_REVIEW_MAX_FILES = 64;
export const AGENT_PROJECT_WORKSPACE_REVIEW_MAX_FILE_BYTES = 8 * 1024;
export const AGENT_PROJECT_WORKSPACE_REVIEW_MAX_TOTAL_BYTES = 32 * 1024;

export function readAgentProjectWorkspaceSnapshot(value: unknown): AgentProjectWorkspaceSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1 || typeof raw.directoryKey !== 'string' || !/^[a-f0-9]{64}$/u.test(raw.directoryKey)
    || typeof raw.complete !== 'boolean' || !Array.isArray(raw.files)
    || raw.files.length > AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_FILES) return null;
  const files: AgentProjectWorkspaceSnapshot['files'] = [];
  const seen = new Set<string>();
  let totalBytes = 0;
  let complete = raw.complete;
  for (const value of raw.files) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const file = value as Record<string, unknown>;
    if (typeof file.path !== 'string' || !file.path || file.path.length > 640
      || file.path.startsWith('/') || /^[a-z]:/iu.test(file.path)
      || file.path.replace(/\\/gu, '/').split('/').some((part) => !part || part === '.' || part === '..')
      || /[\u0000-\u001f]/u.test(file.path)
      || typeof file.digest !== 'string' || !/^[a-f0-9]{64}$/u.test(file.digest)
      || typeof file.size !== 'number' || !Number.isSafeInteger(file.size) || file.size < 0
      || file.size > AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_FILE_BYTES) return null;
    const normalizedPath = file.path.replace(/\\/gu, '/');
    if (isSensitiveAgentProjectWorkspacePath(normalizedPath)) {
      complete = false;
      continue;
    }
    if (seen.has(normalizedPath)) return null;
    seen.add(normalizedPath);
    totalBytes += file.size;
    if (totalBytes > AGENT_PROJECT_WORKSPACE_SNAPSHOT_MAX_TOTAL_BYTES) return null;
    files.push({ path: normalizedPath, digest: file.digest, size: file.size });
  }
  return { version: 1, directoryKey: raw.directoryKey, complete, files };
}

export function readAgentProjectWorkspaceReviewSnapshot(value: unknown): AgentProjectWorkspaceReviewSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const snapshot = readAgentProjectWorkspaceSnapshot(raw.snapshot);
  if (!snapshot || (raw.contents !== undefined && !Array.isArray(raw.contents))) return null;
  const rawContents = Array.isArray(raw.contents) ? raw.contents : [];
  if (rawContents.length > AGENT_PROJECT_WORKSPACE_REVIEW_MAX_FILES) return null;
  const knownPaths = new Set(snapshot.files.map((file) => file.path));
  const seen = new Set<string>();
  const contents: AgentProjectWorkspaceReviewSnapshot['contents'] = [];
  let totalChars = 0;
  for (const rawContent of rawContents) {
    if (!rawContent || typeof rawContent !== 'object' || Array.isArray(rawContent)) return null;
    const content = rawContent as Record<string, unknown>;
    if (typeof content.path !== 'string' || typeof content.content !== 'string') return null;
    const normalizedPath = content.path.replace(/\\/gu, '/');
    if (!knownPaths.has(normalizedPath) || seen.has(normalizedPath) || isSensitiveAgentProjectWorkspacePath(normalizedPath)
      || content.content.length > AGENT_PROJECT_WORKSPACE_REVIEW_MAX_FILE_BYTES
      || /[\u0000]/u.test(content.content)) return null;
    totalChars += content.content.length;
    if (totalChars > AGENT_PROJECT_WORKSPACE_REVIEW_MAX_TOTAL_BYTES) return null;
    seen.add(normalizedPath);
    contents.push({ path: normalizedPath, content: content.content });
  }
  return { snapshot, contents, contentsTruncated: raw.contentsTruncated === true };
}

export interface AgentProjectTerminalPort {
  /** Optional fixed probe supplied by the sandbox adapter, never taken from a request. */
  readonly observationCommand?: string;
  /** Fixed dependency restore only when the adapter verifies an authorized project and trusted lockfile. */
  automaticDependencyRestoreCommand?(directory: string, scriptName?: string, packageManager?: AgentProjectPackageManager): string | undefined;
  /** Fixed wheel-only restore into an authorized project-local directory for a hash-locked requirements file. */
  automaticPythonDependencyRestoreCommand?(directory: string, failedCommand: string): string | undefined;
  /** Fixed Go module download only when go.mod/go.sum are validated for the public checksum service. */
  automaticGoDependencyRestoreCommand?(directory: string, failedCommand: string): string | undefined;
  /** Fixed Cargo fetch only when Cargo.lock contains checksummed crates.io packages and no source overrides. */
  automaticCargoDependencyRestoreCommand?(directory: string, failedCommand: string): string | undefined;
  /** Fixed NuGet restore only when one project has a complete checksummed packages.lock.json. */
  automaticDotnetDependencyRestoreCommand?(directory: string, failedCommand: string): string | undefined;
  /** Rustup toolchain preparation policy for an explicit Rust project command. */
  automaticRustToolchainRequest?(directory: string, failedCommand: string): AgentRustToolchainRequest | undefined;
  listAuthorizedRoots(): readonly string[];
  validateDirectory(directory: string, authorizedRoots: readonly string[]): AgentProjectCommandSelection;
  /** Read-only snapshot; file contents and fingerprints must never be returned to the user or model. */
  snapshotWorkspace?(directory: string): Promise<AgentProjectWorkspaceSnapshot | null>;
  /** Private, ephemeral text capture for one live diff. Callers must persist only its fingerprint snapshot. */
  snapshotWorkspaceForReview?(directory: string): Promise<AgentProjectWorkspaceReviewSnapshot | null>;
  run(input: AgentProjectTerminalRequest, options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
    readOnly?: boolean;
    receipt?: AgentCommandReceipt;
    onOutput?: AgentProjectTerminalOutputListener;
    preparedToolchain?: {
      kind: AgentProjectTerminalSupervisorToolchainSetup['kind'];
      rootDirectory: string;
      supervisorJobId?: string;
    };
    /** Keep the native sandbox handle in the external supervisor until this task record is acknowledged. */
    backgroundJob?: boolean;
    /** Persist the supervisor attempt ID before its process starts, so service restart recovery can reattach safely. */
    onBackgroundCommand?: (supervisorJobId: string, preparedToolchain?: {
      kind: AgentProjectTerminalSupervisorToolchainSetup['kind'];
      rootDirectory: string;
    }) => Promise<void>;
    /** Persist setup intent before the independent supervisor starts installing a missing toolchain. */
    onBackgroundToolchainSetup?: (
      supervisorJobId: string,
      setup: AgentProjectTerminalSupervisorToolchainSetup,
    ) => Promise<void>;
  }): Promise<AgentProjectTerminalResult>;
}

/** JSON-safe request copied into the independent terminal supervisor process. */
export type AgentProjectTerminalSupervisorSpawnRequest = {
  command: string;
  workingDirectory: string;
  timeoutMs: number;
  environment: Record<string, string | undefined>;
  inheritDefaultEnvironment: boolean;
  containment: { type: 'process' };
  filesystem: { readwritePaths: string[]; readonlyPaths: string[] };
  network: {
    egress: { default: 'deny'; allow?: Array<{ ports: Array<{ protocol: 'tcp' | 'udp'; port: number }> }> };
    ingress: { default: 'deny'; hostLoopback: 'deny' };
  };
  ui: { disable: boolean; clipboard: 'none'; allowInputInjection: false };
};

export type AgentProjectTerminalSupervisorToolchainSetup =
  | { kind: 'python'; requestedMinor?: string }
  | { kind: 'go' }
  | { kind: 'dotnet'; sdkVersion?: string }
  | { kind: 'java'; featureVersion?: string }
  | { kind: 'rust'; channel: string; components: string[]; targets: string[] };

export type AgentProjectTerminalSupervisorJobRequest =
  | { kind: 'sandbox'; request: AgentProjectTerminalSupervisorSpawnRequest }
  | { kind: 'toolchain_setup'; setup: AgentProjectTerminalSupervisorToolchainSetup };

export type AgentProjectTerminalSupervisorState =
  | 'starting' | 'running' | 'succeeded' | 'failed' | 'timed_out' | 'cancelled' | 'unknown';

export type AgentProjectTerminalSupervisorSnapshot = {
  id: string;
  state: AgentProjectTerminalSupervisorState;
  version: number;
  createdAt: number;
  updatedAt: number;
  processId?: number;
  warnings: boolean;
  output: AgentProjectTerminalJobOutputRead;
  result?: {
    exitCode: number | null;
    timedOut: boolean;
    cancelled: boolean;
    durationMs: number;
    /** Internal local IPC result used to continue one persisted command after setup. */
    toolchainRootDirectory?: string;
  };
  error?: string;
};

export type AgentProjectTerminalSupervisorRpcRequest =
  | { version: 1; token: string; action: 'probe'; request: AgentProjectTerminalSupervisorSpawnRequest }
  | { version: 1; token: string; action: 'start'; id: string; request: AgentProjectTerminalSupervisorJobRequest; retainUntilAck: boolean }
  | { version: 1; token: string; action: 'snapshot'; id: string; outputOffset: number }
  | { version: 1; token: string; action: 'wait'; id: string; outputOffset: number; afterVersion: number; timeoutMs: number }
  | { version: 1; token: string; action: 'cancel'; id: string }
  | { version: 1; token: string; action: 'ack'; id: string }
  | { version: 1; token: string; action: 'list_unacked' };

export type AgentProjectTerminalSupervisorRpcResponse =
  | { ok: true; probe?: { ready: boolean; warningCount: number; error: boolean }; job?: AgentProjectTerminalSupervisorSnapshot; jobs?: string[] }
  | { ok: false; errorCode: string; error: string };

/** Reject malformed shell text and obvious literal credentials before it reaches approval storage. */
export function isValidAgentProjectTerminalCommand(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const command = value.trim();
  if (!command || command.length > AGENT_PROJECT_TERMINAL_COMMAND_MAX_LENGTH || /[\u0000-\u0008\u000b-\u001f\u007f]/u.test(command)) return false;
  if (/\b(?:sk-[\w-]{16,}|gh[pousr]_[\w]{16,}|github_pat_[\w]{16,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})\b/u.test(command)) return false;
  return !/\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|passwd|secret|authorization)\b\s*[:=]\s*['"]?[^$\s'"]{4,}/iu.test(command);
}
