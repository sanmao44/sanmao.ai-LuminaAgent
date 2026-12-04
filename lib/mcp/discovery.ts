import { loadMcpToolRuntime } from './tools';
import { scheduleManagedGithubMcpUpdates } from './update-manager';
import type { McpServerConfig } from './types';

export type McpCapability = {
  id: string;
  name: string;
  tools: Array<{ name: string; description: string; readOnly: boolean; blocked: boolean }>;
};

const MCP_DISCOVERY_SERVER_TIMEOUT_MS = 4_000;
const MCP_DISCOVERY_SELECT_TIMEOUT_MS = 6_000;

async function withTimeout<T>(task: Promise<T>, timeoutMs: number, onTimeout?: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error('MCP capability discovery timed out');
          onTimeout?.();
          reject(error);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Discovery is read-only. A model can select existing IDs, never grant permissions. */
export async function discoverMcpForRequest(options: {
  servers: readonly McpServerConfig[];
  signal?: AbortSignal;
  select: (capabilities: McpCapability[], signal?: AbortSignal) => Promise<unknown>;
  load?: typeof loadMcpToolRuntime;
  scheduleUpdates?: typeof scheduleManagedGithubMcpUpdates;
  fallbackToAvailable?: boolean;
}) {
  options.signal?.throwIfAborted();
  const servers = options.servers.filter((server) => server.enabled);
  (options.scheduleUpdates || scheduleManagedGithubMcpUpdates)(servers);
  const load = options.load || loadMcpToolRuntime;
  type McpRuntime = Awaited<ReturnType<typeof loadMcpToolRuntime>>;
  const runtimes = await Promise.all(servers.map(async (server): Promise<McpRuntime> => {
    try {
      return await withTimeout(load({
        servers: [server], signal: options.signal, timeouts: { init: 4_000, list: 4_000 },
      }), MCP_DISCOVERY_SERVER_TIMEOUT_MS);
    } catch (error) {
      if (options.signal?.aborted) throw options.signal.reason || error;
      return { servers: [], tools: [] } as McpRuntime;
    }
  }));
  options.signal?.throwIfAborted();
  const capabilities = runtimes.flatMap((runtime, index) => runtime.tools.length ? [{
    id: servers[index].id,
    name: servers[index].name,
    tools: runtime.tools.map((tool) => ({
      name: tool.mcp!.toolName,
      description: tool.description.slice(0, 360),
      readOnly: tool.mcp!.readOnly,
      blocked: tool.mcp!.blocked,
    })),
  }] : []);
  const availableIds = new Set(capabilities.map((capability) => capability.id));
  const unavailable = servers.filter((server) => !availableIds.has(server.id)).map((server) => server.name);
  if (!availableIds.size) return { serverIds: [] as string[], unavailable };
  let result: unknown;
  if (capabilities.length === 1) {
    result = [capabilities[0].id];
  } else {
    const selectionController = new AbortController();
    const abortSelectionFromParent = () => selectionController.abort(options.signal?.reason);
    if (options.signal?.aborted) abortSelectionFromParent();
    else options.signal?.addEventListener('abort', abortSelectionFromParent, { once: true });
    try {
      result = await withTimeout(
        options.select(capabilities, selectionController.signal),
        MCP_DISCOVERY_SELECT_TIMEOUT_MS,
        () => selectionController.abort(new Error('MCP capability discovery timed out')),
      );
    } catch (error) {
      if (options.signal?.aborted) throw options.signal.reason || error;
      if (!options.fallbackToAvailable) throw error;
    } finally {
      options.signal?.removeEventListener('abort', abortSelectionFromParent);
    }
  }
  options.signal?.throwIfAborted();
  const selected: string[] | null = Array.isArray(result)
    && result.every((id): id is string => typeof id === 'string' && availableIds.has(id)) ? result : null;
  if (!selected && !options.fallbackToAvailable) throw new Error('MCP 能力选择结果无效，尚未执行操作，请重试或切换模型');
  // An explicit MCP request has already passed the route gate. Let the task
  // model choose among the verified candidates when the selector abstains.
  const serverIds = selected && (selected.length || !options.fallbackToAvailable) ? [...new Set(selected)] : [...availableIds];
  return { serverIds, unavailable };
}
