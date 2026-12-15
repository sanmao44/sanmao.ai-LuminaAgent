import type { AgentCommandReceipt } from './local-command';
import type { AgentProjectCommandSelection } from './project-command';

export const AGENT_PROJECT_TERMINAL_COMMAND_MAX_LENGTH = 2_048;
export const AGENT_PROJECT_TERMINAL_EXIT_NONZERO = 'PROJECT_TERMINAL_EXIT_NONZERO';
const NPM_RESTORE_OPTIONS = 'ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org/';
export const PROJECT_PYTHON_PIP_RESTORE_OPTIONS = '-m pip install --require-hashes --only-binary=:all: --upgrade --no-input --disable-pip-version-check --index-url=https://pypi.org/simple/ -r requirements.txt';
export const PROJECT_PYTHON_DEPENDENCY_DIRECTORY = '.sanmao-agent-python-deps';
export const PROJECT_NPM_DEPENDENCY_RESTORE_COMMAND = {
  posix: `npm ${NPM_RESTORE_OPTIONS}`,
  windows: `npm.cmd ${NPM_RESTORE_OPTIONS}`,
} as const;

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

export type AgentProjectDependencyRuntime = 'node' | 'python' | 'unknown';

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
  automaticDependencyRestoreCommand?(directory: string, npmScript?: string): string | undefined;
  /** Fixed wheel-only restore into an authorized project-local directory for a hash-locked requirements file. */
  automaticPythonDependencyRestoreCommand?(directory: string, failedCommand: string): string | undefined;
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
