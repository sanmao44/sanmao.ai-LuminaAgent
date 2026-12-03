export type AgentAssistantCheckpointInput = {
  phase: 'before_tool' | 'after_tool' | 'waiting' | 'terminal';
  toolCallId?: string;
  toolName?: string;
  idempotencyKey?: string;
  inputDigest?: string;
  outputDigest?: string;
  outcome: 'not_started' | 'completed' | 'failed' | 'deferred' | 'unknown';
  replay: 'safe' | 'unsafe' | 'manual';
};

/** Controls a live assistant application run between bounded operations. */
export type AgentAssistantExecutionControl = {
  signal: AbortSignal;
  readSteering?(): readonly string[];
  checkpoint(options?: {
    completedToolCall?: boolean;
    checkpoint?: AgentAssistantCheckpointInput;
    /** Opaque bounded context; the Agent Application owns its schema. */
    executionContext?: unknown;
    beforePause?: () => Promise<void>;
    afterResume?: () => Promise<void>;
  }): Promise<void>;
  now(): number;
};

export type AgentJsonOutput = {
  kind: 'json';
  body: Record<string, unknown>;
  status?: number;
  /** First-party application copy only. Never forward tool or provider diagnostics here. */
  publicError?: string;
};

export type AgentStreamOutput = {
  kind: 'stream';
  body: ReadableStream<Uint8Array>;
  status?: number;
  headers?: Record<string, string>;
};

export type AgentApplicationOutput = AgentJsonOutput | AgentStreamOutput;

export function applicationJson(body: Record<string, unknown>, options?: Pick<AgentJsonOutput, 'status' | 'publicError'>): AgentJsonOutput {
  return { kind: 'json', body, ...options };
}

export function applicationStream(body: ReadableStream<Uint8Array>, headers?: Record<string, string>, status?: number): AgentStreamOutput {
  return { kind: 'stream', body, ...(headers ? { headers } : {}), ...(status === undefined ? {} : { status }) };
}
