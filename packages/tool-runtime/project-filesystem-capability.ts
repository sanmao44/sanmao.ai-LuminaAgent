import type { ChatMessage } from '../contracts/chat';
import type {
  AgentProjectFilesystemPort,
  AgentProjectFilesystemRequest,
} from '../contracts/project-filesystem';
import type { ToolRuntimeCall } from './runtime';

const toolMessage = (callId: string | undefined, payload: unknown): ChatMessage => ({
  role: 'tool',
  tool_call_id: callId,
  content: JSON.stringify(payload),
});

function parseRequest(args: Record<string, unknown>): AgentProjectFilesystemRequest | null {
  const operation = args.operation;
  const path = typeof args.path === 'string' ? args.path : undefined;
  if (operation === 'list') return { operation, ...(path !== undefined ? { path } : {}), ...(typeof args.maxEntries === 'number' ? { maxEntries: args.maxEntries } : {}) };
  if (operation === 'read' && path) return { operation, path,
    ...(typeof args.startLine === 'number' ? { startLine: args.startLine } : {}),
    ...(typeof args.maxLines === 'number' ? { maxLines: args.maxLines } : {}) };
  if (operation === 'search' && typeof args.query === 'string') return { operation, ...(path !== undefined ? { path } : {}), query: args.query };
  if (operation === 'create' && path && typeof args.content === 'string') return { operation, path, content: args.content };
  if (operation === 'create_tree' && path && Array.isArray(args.files)) {
    const files = args.files.flatMap((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
      const item = entry as Record<string, unknown>;
      return typeof item.path === 'string' && typeof item.content === 'string'
        ? [{ path: item.path, content: item.content }]
        : [];
    });
    if (files.length === args.files.length) return { operation, path, files };
  }
  if (operation === 'edit' && path && Array.isArray(args.edits)) {
    const edits = args.edits.flatMap((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
      const item = entry as Record<string, unknown>;
      return typeof item.oldText === 'string' && typeof item.newText === 'string'
        ? [{ oldText: item.oldText, newText: item.newText }]
        : [];
    });
    if (edits.length === args.edits.length) return { operation, path, edits };
  }
  if (operation === 'download' && typeof args.url === 'string') {
    return { operation, url: args.url, ...(path !== undefined ? { path } : {}) };
  }
  return null;
}

/** Execute local file operations through the request-scoped project filesystem port. */
export async function executeProjectFilesystemCapability(input: {
  call: ToolRuntimeCall;
  args: Record<string, unknown>;
  signal: AbortSignal;
  port?: AgentProjectFilesystemPort;
  directory?: string;
  authorizeFullAccessProjectWrite?: () => Promise<boolean>;
  allowedPublicDownloadUrls?: readonly string[];
}) {
  const request = parseRequest(input.args);
  if (!request) {
    const result = { ok: false, error: '项目文件操作参数无效；请提供匹配 operation 的相对路径和正文。', errorCode: 'INVALID_PROJECT_FILE_ARGUMENTS' };
    return { message: toolMessage(input.call.id, result), result };
  }
  if (!input.port || !input.directory) {
    const result = { ok: false, error: '没有已授权的项目文件能力；本次没有访问文件。', errorCode: 'PROJECT_FILESYSTEM_UNAVAILABLE' };
    return { message: toolMessage(input.call.id, result), result };
  }
  try {
    const modifiesProject = request.operation === 'create' || request.operation === 'create_tree' || request.operation === 'edit' || request.operation === 'download';
    const writeAuthorization = modifiesProject && await input.authorizeFullAccessProjectWrite?.()
      ? 'full-access-selected-project' as const
      : undefined;
    const result = await input.port.execute({
      directory: input.directory,
      request,
      ...(writeAuthorization ? { writeAuthorization } : {}),
      ...(input.allowedPublicDownloadUrls ? { allowedPublicDownloadUrls: input.allowedPublicDownloadUrls } : {}),
      signal: input.signal,
    });
    return { message: toolMessage(input.call.id, result), result };
  } catch (error) {
    if (input.signal.aborted) throw input.signal.reason || error;
    const result = { ok: false, operation: request.operation, error: error instanceof Error ? error.message : '项目文件操作失败。', errorCode: 'PROJECT_FILESYSTEM_FAILED' };
    return { message: toolMessage(input.call.id, result), result };
  }
}
