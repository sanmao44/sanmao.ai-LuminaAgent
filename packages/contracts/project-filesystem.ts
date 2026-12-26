export const AGENT_PROJECT_FILE_MAX_BYTES = 2 * 1024 * 1024;
export const AGENT_PROJECT_DOWNLOAD_MAX_BYTES = 20 * 1024 * 1024;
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
  | { operation: 'edit'; path: string; edits: Array<{ oldText: string; newText: string }> }
  | { operation: 'download'; url: string; path?: string };

export type AgentProjectArchiveFile = { path: string; data: Uint8Array };
export type AgentProjectArchiveReadResult =
  | { ok: true; path: string; files: AgentProjectArchiveFile[]; totalBytes: number }
  | { ok: false; path?: string; error: string };
export type AgentProjectFilesystemResult = {
  ok: boolean;
  operation: AgentProjectFilesystemRequest['operation'];
  path?: string;
  text: string;
  errorCode?: string;
  truncated?: boolean;
  verified?: boolean;
  sizeBytes?: number;
  sha256?: string;
  createdFiles?: string[];
};

/** Local, project-scoped source access. The caller supplies only the already-selected directory. */
export type AgentProjectFilesystemPort = {
  execute(input: {
    directory: string;
    request: AgentProjectFilesystemRequest;
    /** Server-derived, request-local permission for the exact selected project root. */
    writeAuthorization?: 'full-access-selected-project';
    /** Exact public HTTPS URLs supplied by the user for this download turn. */
    allowedPublicDownloadUrls?: readonly string[];
    signal?: AbortSignal;
  }): Promise<AgentProjectFilesystemResult>;
  /** Server-side delivery archive input; this method is not exposed as a model tool. */
  collectArtifactFiles?(input: { directory: string; path: string; signal?: AbortSignal }): Promise<AgentProjectArchiveReadResult>;
};
