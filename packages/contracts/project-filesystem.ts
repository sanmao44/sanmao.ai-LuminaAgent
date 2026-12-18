export const AGENT_PROJECT_FILE_MAX_BYTES = 2 * 1024 * 1024;
export const AGENT_PROJECT_FILE_MAX_READ_LINES = 400;
export const AGENT_PROJECT_FILE_MAX_LIST_ENTRIES = 200;

export type AgentProjectFilesystemRequest =
  | { operation: 'list'; path?: string; maxEntries?: number }
  | { operation: 'read'; path: string; startLine?: number; maxLines?: number }
  | { operation: 'search'; path?: string; query: string }
  | { operation: 'create'; path: string; content: string }
  | { operation: 'edit'; path: string; edits: Array<{ oldText: string; newText: string }> };

export type AgentProjectFilesystemResult = {
  ok: boolean;
  operation: AgentProjectFilesystemRequest['operation'];
  path?: string;
  text: string;
  errorCode?: string;
  truncated?: boolean;
  verified?: boolean;
};

/** Local, project-scoped source access. The caller supplies only the already-selected directory. */
export type AgentProjectFilesystemPort = {
  execute(input: {
    directory: string;
    request: AgentProjectFilesystemRequest;
    signal?: AbortSignal;
  }): Promise<AgentProjectFilesystemResult>;
};
