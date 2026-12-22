import type { AgentCommandStepListener } from './local-command';
/** Safe, read-only projection of registered worktrees in an authorized project. */
export type AgentProjectWorktreeEntry = {
  /** A project-relative label or a redacted external location; never an absolute path. */
  location: string;
  current: boolean;
  branch?: string;
  head?: string;
  detached: boolean;
  locked: boolean;
  prunable: boolean;
};

export type AgentProjectWorktreeInventoryResult =
  | {
      ok: true;
      complete: boolean;
      truncated: boolean;
      worktrees: AgentProjectWorktreeEntry[];
      message?: string;
    }
  | { ok: false; error: string; errorCode: string };

export type AgentProjectWorktreeCreateResult =
  | {
      ok: true;
      created: boolean;
      relativePath: string;
      branch: string;
      baseCommit: string;
      message: string;
    }
  | { ok: false; error: string; errorCode: string };

/** Private, project-relative identity retained for fail-closed AgentRun resume. */
export type AgentProjectWorktreeApplyResult =
  | {
      ok: true;
      applied: boolean;
      alreadyApplied: boolean;
      changedFiles: number;
      added: number;
      modified: number;
      deleted: number;
      message: string;
    }
  | { ok: false; error: string; errorCode: string };
export type AgentProjectWorktreeIdentity = {
  relativePath: string;
  branch: string;
  baseCommit: string;
};

export function readAgentProjectWorktreeIdentity(value: unknown): AgentProjectWorktreeIdentity | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.relativePath !== 'string' || typeof raw.branch !== 'string' || typeof raw.baseCommit !== 'string') return undefined;
  const pathMatch = /^\.sanmao-agent-worktrees\/agent-([a-f0-9]{20})$/u.exec(raw.relativePath);
  const branchMatch = /^sanmao\/agent-([a-f0-9]{20})$/u.exec(raw.branch);
  if (!pathMatch || !branchMatch || pathMatch[1] !== branchMatch[1] || !/^[a-f0-9]{12,64}$/u.test(raw.baseCommit)) return undefined;
  return { relativePath: raw.relativePath, branch: raw.branch, baseCommit: raw.baseCommit };
}

/** Host-specific canonical paths and stable AgentRun worktree identity. */
export type AgentProjectWorktreeInfrastructurePort = {
  canonicalPath(value: string): string | null;
  pathKey(value: string): string;
  isWithin(parent: string, child: string): boolean;
  /** Existing path segments must be ordinary directories; missing suffixes remain creatable. */
  validateCreateTarget(parent: string, relativePath: string): boolean;
  reserve(runId: string, projectDirectory: string): { relativePath: string; branch: string; targetDirectory: string } | null;
  /** Apply only this AgentRun's validated worktree diff to its original project, without committing. */
  applyChanges(input: {
    projectDirectory: string;
    worktreeDirectory: string;
    identity: AgentProjectWorktreeIdentity;
    signal: AbortSignal;
    onStep?: AgentCommandStepListener;
  }): Promise<AgentProjectWorktreeApplyResult>;
};
