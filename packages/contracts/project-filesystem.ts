export const AGENT_PROJECT_FILE_MAX_BYTES = 2 * 1024 * 1024;
export const AGENT_PROJECT_FILE_MAX_READ_LINES = 400;
export const AGENT_PROJECT_FILE_MAX_LIST_ENTRIES = 200;
export const AGENT_PROJECT_TREE_MAX_FILES = 80;
export const AGENT_PROJECT_TREE_MAX_TOTAL_BYTES = 8 * 1024 * 1024;

export type AgentProjectFilesystemRequest =
  | { operation: 'list'; path?: string; maxEntries?: number }
  | { operation: 'read'; path: string; startLine?: number; maxLines?: number }
  | { operation: 'search'; path?: string; query: string }
  | { operation: 'create'; path: string; content: string }
  | { operation: 'create_tree'; path: string; files: Array<{ path: string; content: string }> }
  | { operation: 'edit'; path: string; edits: Array<{ oldText: string; newText: string }> };

export type AgentProjectFilesystemResult = {
  ok: boolean;
  operation: AgentProjectFilesystemRequest['operation'];
  path?: string;
  text: string;
  errorCode?: string;
  truncated?: boolean;
  verified?: boolean;
  createdFiles?: string[];
};

/** Local, project-scoped source access. The caller supplies only the already-selected directory. */
export type AgentProjectFilesystemPort = {
  execute(input: {
    directory: string;
    request: AgentProjectFilesystemRequest;
    /** Server-derived, request-local permission for the exact selected project root. */
    writeAuthorization?: 'full-access-selected-project';
    /** Original selected root anchoring a full-access grant for an AgentRun worktree. */
    authorizationRoot?: string;
    signal?: AbortSignal;
  }): Promise<AgentProjectFilesystemResult>;
};
