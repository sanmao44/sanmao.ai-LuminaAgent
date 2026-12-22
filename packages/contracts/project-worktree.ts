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
