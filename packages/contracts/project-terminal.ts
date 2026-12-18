import type { AgentCommandReceipt } from './local-command';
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
export type ProjectTerminalObservation = {
  markers?: string[];
  scripts?: string[];
  version?: string;
  tests?: { total: number; passed: number; failed: number };
};

/** Explicit shell text is subject to the selected project policy. */
export type AgentProjectTerminalRequest = { command: string; directory: string };
export type AgentProjectTerminalResult = {
  command: string;
  directory: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  cancelled: boolean;
  outputTruncated: boolean;
  error?: string;
};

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
  run(input: AgentProjectTerminalRequest, options?: { signal?: AbortSignal; timeoutMs?: number; readOnly?: boolean; receipt?: AgentCommandReceipt }): Promise<AgentProjectTerminalResult>;
}

/** Reject malformed shell text and obvious literal credentials before it reaches approval storage. */
export function isValidAgentProjectTerminalCommand(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const command = value.trim();
  if (!command || command.length > AGENT_PROJECT_TERMINAL_COMMAND_MAX_LENGTH || /[\u0000-\u0008\u000b-\u001f\u007f]/u.test(command)) return false;
  if (/\b(?:sk-[\w-]{16,}|gh[pousr]_[\w]{16,}|github_pat_[\w]{16,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})\b/u.test(command)) return false;
  return !/\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|passwd|secret|authorization)\b\s*[:=]\s*['"]?[^$\s'"]{4,}/iu.test(command);
}
