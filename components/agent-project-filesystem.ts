import { findMcpCatalogRuntimeSummary, type McpCatalogRuntimeSummary } from '@/packages/contracts/mcp-runtime';

export type AgentFilesystemFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
export type AgentFilesystemProgress = (message: string) => void;

async function requestJson(fetcher: AgentFilesystemFetch, init?: RequestInit): Promise<unknown> {
  const response = await fetcher('/api/tools', { cache: 'no-store', ...init });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof payload === 'object' && payload !== null && 'error' in payload && typeof payload.error === 'string'
      ? payload.error : '本地文件工具操作失败，请重试。';
    throw new Error(message);
  }
  return payload;
}

export async function readAgentFilesystemStatus(fetcher: AgentFilesystemFetch = fetch, signal?: AbortSignal) {
  const payload = await requestJson(fetcher, { method: 'GET', ...(signal ? { signal } : {}) });
  return findMcpCatalogRuntimeSummary(payload, 'filesystem');
}

async function runCatalogAction(fetcher: AgentFilesystemFetch, action: 'install' | 'start') {
  return requestJson(fetcher, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, id: 'filesystem' }),
  });
}

export async function ensureAgentFilesystemReady(
  fetcher: AgentFilesystemFetch = fetch,
  onProgress: AgentFilesystemProgress = () => undefined,
): Promise<McpCatalogRuntimeSummary> {
  let status = await readAgentFilesystemStatus(fetcher);
  if (!status) throw new Error('读取不到本地文件工具状态，请打开工具面板检查。');
  if (status.state === 'unavailable') throw new Error('本机当前环境不支持启动 Filesystem。');
  if (status.state === 'installing') throw new Error('Filesystem 正在安装，请完成后再试。');

  if (!status.installed) {
    onProgress('正在安装官方文件工具…');
    const installed = await runCatalogAction(fetcher, 'install');
    status = findMcpCatalogRuntimeSummary(installed, 'filesystem') || await readAgentFilesystemStatus(fetcher) || status;
  }
  if (!status.installed) throw new Error(status.error || 'Filesystem 尚未安装完成，请稍后重试。');

  if (!status.enabled || !status.running || status.argsStale) {
    onProgress('正在连接当前项目…');
    const started = await runCatalogAction(fetcher, 'start');
    status = findMcpCatalogRuntimeSummary(started, 'filesystem') || await readAgentFilesystemStatus(fetcher) || status;
  }
  if (!status.enabled || !status.running || status.argsStale) {
    throw new Error(status.error || 'Filesystem 尚未就绪；没有访问项目文件，请重试或打开工具面板查看状态。');
  }
  return status;
}
