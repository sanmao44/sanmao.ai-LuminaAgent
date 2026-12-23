export const AGENT_TERMINAL_MAX_INPUT_LENGTH = 8_192;
export const AGENT_TERMINAL_MIN_ROWS = 8;
export const AGENT_TERMINAL_MAX_ROWS = 240;
export const AGENT_TERMINAL_MIN_COLUMNS = 20;
export const AGENT_TERMINAL_MAX_COLUMNS = 400;

export type AgentTerminalSessionState = 'running' | 'stopping' | 'exited' | 'failed' | 'unknown';

export type AgentTerminalSession = {
  id: string;
  directory: string;
  state: AgentTerminalSessionState;
  createdAt: number;
  updatedAt: number;
  exitCode: number | null;
};

export type AgentTerminalOutputChunk = {
  sequence: number;
  data: string;
};

/** A bounded live view of one local, project-scoped PTY session. */
export type AgentTerminalSessionSnapshot = {
  session: AgentTerminalSession;
  output: AgentTerminalOutputChunk[];
  nextSequence: number;
  outputTruncated: boolean;
  error?: string;
};

export type AgentTerminalSessionPort = {
  start(input: {
    owner: string;
    directory: string;
    rows: number;
    columns: number;
  }): Promise<AgentTerminalSessionSnapshot>;
  read(input: { owner: string; sessionId: string; after: number }): AgentTerminalSessionSnapshot | null;
  write(input: { owner: string; sessionId: string; data: string }): boolean;
  resize(input: { owner: string; sessionId: string; rows: number; columns: number }): boolean;
  stop(input: { owner: string; sessionId: string }): Promise<AgentTerminalSessionSnapshot | null>;
};

export function isAgentTerminalSessionId(value: unknown): value is string {
  return typeof value === 'string'
    && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(value);
}

export function isAgentTerminalSize(value: unknown): value is Record<string, unknown> & { rows: number; columns: number } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const size = value as { rows?: unknown; columns?: unknown };
  return typeof size.rows === 'number' && Number.isInteger(size.rows)
    && size.rows >= AGENT_TERMINAL_MIN_ROWS && size.rows <= AGENT_TERMINAL_MAX_ROWS
    && typeof size.columns === 'number' && Number.isInteger(size.columns)
    && size.columns >= AGENT_TERMINAL_MIN_COLUMNS && size.columns <= AGENT_TERMINAL_MAX_COLUMNS;
}

export function isAgentTerminalInput(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= AGENT_TERMINAL_MAX_INPUT_LENGTH;
}
