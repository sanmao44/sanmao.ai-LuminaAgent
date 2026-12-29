import type { AgentConnectDecision, AgentConnectModels, AgentConnectModelSettings, AgentConnectSettingsState } from '@/packages/contracts/agent-connect';

async function request<T>(path: string, body?: AgentConnectDecision | AgentConnectModels, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/agent-connect/access' + path, {
    cache: 'no-store', signal,
    ...(body ? { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || '无法读取本机接入设置，请刷新重试。');
  }
  return response.json();
}

export const connectModels = (selection?: AgentConnectModels, signal?: AbortSignal) =>
  request<AgentConnectModelSettings>('?view=models', selection, signal);
export const connectPermissions = (decision?: AgentConnectDecision, signal?: AbortSignal) =>
  request<AgentConnectSettingsState>('', decision, signal);
