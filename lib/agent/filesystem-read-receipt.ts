import type { AgentFilesystemReadReceipt } from '@/packages/contracts/agent-execution-step';
import { describeAuthorizedFilesystemPath } from '@/lib/mcp/filesystem-roots';

const FILE_READS = new Set(['read_file', 'read_text_file']);
const SHA256 = /^[a-f0-9]{64}$/u;

type Input = {
  catalogId?: string;
  transport?: string;
  toolName: string;
  serverName: string;
  args: Record<string, unknown>;
  outcome: unknown;
  readRoots: readonly string[];
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Record only successful reads from the local Filesystem MCP and authorized roots. */
export function createAgentFilesystemReadReceipt(input: Input): AgentFilesystemReadReceipt | undefined {
  if (input.catalogId !== 'filesystem' || input.transport !== 'stdio' || !FILE_READS.has(input.toolName)) return undefined;
  const outcome = record(input.outcome);
  if (!outcome || outcome.ok !== true || outcome.source !== `MCP · ${input.serverName}`
    || typeof input.args.path !== 'string' || !input.readRoots.length) return undefined;
  const display = describeAuthorizedFilesystemPath(input.args.path, input.readRoots);
  if (!display) return undefined;
  return {
    path: { role: 'target', ...display },
    status: 'succeeded',
    content_digest_recorded: typeof outcome.fileTextSha256 === 'string' && SHA256.test(outcome.fileTextSha256),
  };
}
