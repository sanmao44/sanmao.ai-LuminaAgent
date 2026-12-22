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

/** Host-specific canonical paths and stable AgentRun worktree identity. */
export type AgentProjectWorktreeInfrastructurePort = {
  canonicalPath(value: string): string | null;
  pathKey(value: string): string;
  isWithin(parent: string, child: string): boolean;
  reserve(runId: string, projectDirectory: string): { relativePath: string; branch: string; targetDirectory: string } | null;
};
