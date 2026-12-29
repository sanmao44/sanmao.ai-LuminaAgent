/** The external stdio client can request a pairing, never supply its own grant. */
export const AGENT_CONNECT_MODEL_KINDS = ['chat', 'image', 'video', 'audio'] as const;
export type AgentConnectModelKind = typeof AGENT_CONNECT_MODEL_KINDS[number];
/** 'auto' follows platform routing, 'off' disables the family, otherwise an exact registry ID. */
export type AgentConnectModels = Record<AgentConnectModelKind, string>;
export type AgentConnectModelSettings = {
  selection: AgentConnectModels;
  options: Array<{ id: string; kind: AgentConnectModelKind; displayName: string; providerName: string; capabilities: string[] }>;
};
export type AgentConnectMode = 'read' | 'full';
export const AGENT_CONNECT_MINUTES = [60, 480] as const;
export type AgentConnectService = {
  id: string;
  name: string;
  allowWrite: boolean;
};
export type AgentConnectStatus =
  | { state: 'unpaired' }
  | { state: 'pending'; code: string; expiresAt: number }
  | { state: 'active'; code: string; expiresAt: number; mode: AgentConnectMode; mediaModels: boolean; history: boolean; chat: boolean; services: AgentConnectService[] };

export type AgentConnectSettingsState = {
  services: Array<AgentConnectService & { revision: string }>;
  connections: Array<Exclude<AgentConnectStatus, { state: 'unpaired' }> & { requestId: string; client: string }>;
};
export type AgentConnectDecision =
  | { action: 'revoke'; requestId: string }
  | {
    action: 'approve'; requestId: string; mode: AgentConnectMode;
    minutes: typeof AGENT_CONNECT_MINUTES[number]; mediaModels: boolean; history: boolean; chat: boolean;
    services: Array<{ id: string; revision: string }>;
  };
export type AgentConnectOperation =
  | { action: 'status' | 'models' }
  | { action: 'request'; client: string }
  | { action: 'chat'; prompt: string; modelId?: string }
  | { action: 'history'; limit: number; offset: number }
  | { action: 'list'; serverId?: string; query?: string; offset: number }
  | { action: 'call'; serverId: string; tool: string; arguments: Record<string, unknown> };
