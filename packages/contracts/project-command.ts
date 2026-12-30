import type { AgentCommandReceipt } from './local-command';

export const AGENT_PROJECT_COMMAND_IDS = ['test', 'lint', 'build', 'check'] as const;

export type AgentProjectCommandId = typeof AGENT_PROJECT_COMMAND_IDS[number];
export type AgentLocalProjectCheck = AgentProjectCommandId | 'typecheck';

/** A public revision only; the capability is held in an HttpOnly cookie. */
export const AGENT_PROJECT_GRANT_HEADER = 'x-sanmao-project-grant';
export const AGENT_PROJECT_GRANT_TTL_MS = 30 * 60_000;
export function isAgentProjectGrantRevision(value: unknown): value is string {
  return typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/u.test(value);
}
export type AgentProjectGrant = { revision: string; directory: string; expiresAt: number };
export type AgentProjectAccessState = {
  available: boolean;
  projects: string[];
  commandProjects: string[];
  writeProjects: string[];
  grant: AgentProjectGrant | null;
};

export type AgentProjectPickResult = { directory: string | null; access: AgentProjectAccessState };

export type AgentProjectAccessRequest =
  | { directory: string }
  | { action: 'pick' }
  | { action: 'write'; directory: string; write: boolean }
  | { action: 'remove'; directory: string };

/** Local working context, not permission to run a process or write files. */
export type AgentProjectContext = { projectDirectory?: string | null };

export function isAgentProjectDirectory(value: unknown): value is string {
  return typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= 640
    && !/[\u0000-\u001f]/u.test(value) && /^(?:[a-z]:[\\/]|\/|\\\\)/iu.test(value);
}

export type AgentProjectCommandErrorCode =
  | 'INVALID_COMMAND_ID'
  | 'INVALID_TOOL_ARGUMENTS'
  | 'PROJECT_PATH_REJECTED'
  | 'PROJECT_PATH_CHANGED'
  | 'PROJECT_PATH_AMBIGUOUS'
  | 'PROJECT_MANIFEST_INVALID'
  | 'PROJECT_SCRIPT_NOT_FOUND'
  | 'PROJECT_PACKAGE_MANAGER_NOT_FOUND'
  | 'PROJECT_COMMAND_EXITED_NONZERO'
  | 'PROCESS_NOT_FOUND'
  | 'PROCESS_ACCESS_DENIED'
  | 'PROCESS_START_FAILED'
  | 'PROCESS_TERMINATED'
  | 'COMMAND_TIMEOUT'
  | 'COMMAND_CANCELLED';

export function isAgentProjectCommandId(value: unknown): value is AgentProjectCommandId {
  return typeof value === 'string'
    && (AGENT_PROJECT_COMMAND_IDS as readonly string[]).includes(value);
}

export type AgentProjectCommandRequest = {
  commandId: AgentProjectCommandId;
  directory: string;
};

export type AgentProjectCommandSelection =
  | { ok: true; directory: string }
  | { ok: false; reason: string };

export type AgentProjectCommandResult = {
  commandId: AgentProjectCommandId;
  directory: string;
  executable: string;
  args: readonly string[];
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  cancelled: boolean;
  outputTruncated: boolean;
  error?: string;
  errorCode?: AgentProjectCommandErrorCode;
};

/** Fixed project-script execution port; callers cannot supply shell text or arguments. */
export interface AgentProjectCommandPort {
  listAuthorizedRoots(): readonly string[];
  selectDirectory(input: {
    instruction: string;
    cwd: string;
    authorizedRoots: readonly string[];
    preferredDirectory?: string;
  }): AgentProjectCommandSelection;
  validateDirectory(directory: string, authorizedRoots: readonly string[]): AgentProjectCommandSelection;
  run(input: AgentProjectCommandRequest, options?: { signal?: AbortSignal; timeoutMs?: number; receipt?: AgentCommandReceipt }): Promise<AgentProjectCommandResult>;
}
