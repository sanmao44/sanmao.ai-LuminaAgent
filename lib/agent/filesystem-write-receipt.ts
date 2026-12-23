import { AGENT_FILE_OPERATION_DIFF_CHARS, type AgentFileOperationName, type AgentFileOperationReceipt, type AgentFileOperationPath } from '@/packages/contracts/agent-execution-step';
import { describeAuthorizedFilesystemPath } from '@/lib/mcp/filesystem-roots';

const FILE_OPERATIONS = new Set<AgentFileOperationName>(['write_file', 'edit_file', 'create_directory', 'move_file']);
const SHA256 = /^[a-f0-9]{64}$/u;

type Input = {
  catalogId?: string;
  transport?: string;
  toolName: string;
  serverName: string;
  args: Record<string, unknown>;
  outcome: unknown;
  writeRoots: readonly string[];
  preview?: boolean;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function operationPaths(operation: AgentFileOperationName, args: Record<string, unknown>): Array<{ role: AgentFileOperationPath['role']; value: string }> {
  if (operation === 'move_file') {
    return typeof args.source === 'string' && typeof args.destination === 'string'
      ? [{ role: 'source', value: args.source }, { role: 'destination', value: args.destination }]
      : [];
  }
  return typeof args.path === 'string' ? [{ role: 'target', value: args.path }] : [];
}

function safeDiff(value: string, filePath: AgentFileOperationPath) {
  const lines = value.replace(/\r\n?/gu, '\n').split('\n');
  const displayPath = `${filePath.rootLabel}/${filePath.path}`;
  for (let index = 0; index < Math.min(2, lines.length); index += 1) {
    if (/^(?:---|\+\+\+)\s/u.test(lines[index])) lines[index] = `${lines[index].slice(0, 3)} ${displayPath}`;
  }
  const text = lines.join('\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/gu, '');
  return {
    diff: text.slice(0, AGENT_FILE_OPERATION_DIFF_CHARS),
    ...(text.length > AGENT_FILE_OPERATION_DIFF_CHARS ? { diffTruncated: true } : {}),
  };
}

/** Build a display receipt only from the local Filesystem MCP's structured result envelope. */
export function createAgentFilesystemWriteReceipt(input: Input): AgentFileOperationReceipt | undefined {
  if (input.catalogId !== 'filesystem' || input.transport !== 'stdio' || !FILE_OPERATIONS.has(input.toolName as AgentFileOperationName)) return undefined;
  const outcome = record(input.outcome);
  if (!outcome || typeof outcome.ok !== 'boolean' || outcome.source !== `MCP · ${input.serverName}`) return undefined;

  const operation = input.toolName as AgentFileOperationName;
  const requestedPaths = operationPaths(operation, input.args);
  if (!requestedPaths.length || requestedPaths.length > 2 || !input.writeRoots.length) return undefined;
  const paths: AgentFileOperationPath[] = [];
  for (const requested of requestedPaths) {
    const display = describeAuthorizedFilesystemPath(requested.value, input.writeRoots);
    if (!display) return undefined;
    paths.push({ role: requested.role, ...display });
  }

  const preview = operation === 'edit_file' && (input.preview === true || input.args.dryRun === true);
  const verifiedEdit = operation === 'edit_file' && outcome.editVerified === true
    && typeof outcome.editBaseSha256 === 'string' && SHA256.test(outcome.editBaseSha256);
  const verifiedMove = operation === 'move_file' && outcome.moveVerified === true;
  const verification: AgentFileOperationReceipt['verification'] = preview
    ? 'preview_only'
    : outcome.ok !== true
      ? 'not_verified'
      : verifiedEdit
        ? 'readback_verified'
        : verifiedMove
          ? 'move_verified'
          : 'tool_reported_success';
  const diff = operation === 'edit_file' && outcome.ok === true && typeof outcome.content === 'string'
    && /^(?:---\s|\+\+\+\s)/u.test(outcome.content)
    ? safeDiff(outcome.content, paths[0]) : undefined;

  return {
    operation,
    mode: preview ? 'preview' : 'mutation',
    status: outcome.ok ? 'succeeded' : 'failed',
    paths,
    verification,
    ...(diff ? diff : {}),
  };
}
