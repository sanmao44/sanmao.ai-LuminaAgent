import { createHash, randomUUID } from 'node:crypto';
import { createTaskRepository } from '@/lib/repositories/task-repository';
import { catalogEntryToolsets, catalogEntryWriteGates } from '@/lib/mcp/catalog';
import { listMcpServers } from '@/lib/mcp/store';
import { listFilesystemWriteRoots } from '@/lib/mcp/filesystem-roots';
import type {
  AgentConnectDecision, AgentConnectNeed, AgentConnectPermissions, AgentConnectSettingsState, AgentConnectStatus,
} from '@/packages/contracts/agent-connect';
import type { McpServerConfig } from '@/packages/contracts/mcp';
import type { TaskRepository } from '@/packages/contracts/storage';
import { approvalServerDigest } from './agent-mcp-job';

export class AgentConnectError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

// id is a hash of the stdio process secret. Neither one is a pairing code or a browser identifier.
type Connection = {
  id: string; requestId: string; client: string; createdAt: string; expiresAt: number;
  permission?: AgentConnectPermissions;
  revision?: number;
  needs?: AgentConnectNeed[];
};
const MAX_CONNECTIONS = 16;
const pendingLifetime = 5 * 60_000;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const connections = createTaskRepository<Connection>({
  fileName: 'agent-connect-access.json', fileMode: 0o600, maxList: MAX_CONNECTIONS, cacheReads: false,
});
const describe = ({ id, name, allowWrite }: McpServerConfig) => ({ id, name, allowWrite });
const missing = () => new AgentConnectError(403, '此连接未授权或已过期。调用 sanmao_request_access 后，请用户在「设置 → 智能体接入」核对配对码并授权。');

export function createAgentConnectAccess(options: {
  repository?: Pick<TaskRepository<Connection>, 'find' | 'list' | 'mutate'>;
  servers?: () => McpServerConfig[];
  writeRoots?: () => string[];
  now?: () => number;
} = {}) {
  const store = options.repository ?? connections;
  const now = options.now ?? Date.now;
  function available() {
    return (options.servers ?? listMcpServers)().filter(server => server.enabled).map(server => {
      // Also bind the write checkbox on each filesystem root, not just the server's arguments.
      const roots = server.catalogId === 'filesystem' ? (options.writeRoots ?? listFilesystemWriteRoots)() : [];
      const toolsets = catalogEntryToolsets(server.catalogId);
      const gates = catalogEntryWriteGates(server.catalogId);
      return { server, revision: digest(JSON.stringify([approvalServerDigest(server), roots, toolsets, gates])) };
    });
  }
  function permitted(permission: AgentConnectPermissions, live = available()) {
    return live.filter(({ server, revision }) => permission.services.some(item => item.id === server.id && item.revision === revision))
      .map(item => item.server);
  }
  function project(record: Connection, live?: ReturnType<typeof available>): Exclude<AgentConnectStatus, { state: 'unpaired' }> {
    const details = { code: record.requestId.slice(0, 8).toUpperCase(), expiresAt: record.expiresAt };
    if (!record.permission) return { state: 'pending', ...details };
    const { mode, mediaModels, history, chat } = record.permission;
    return { state: 'active', ...details, mode, mediaModels, history, chat, services: permitted(record.permission, live).map(describe) };
  }
  async function current(secret: string) {
    const record = await store.find(digest(secret));
    return record && record.expiresAt > now() ? record : null;
  }
  return {
    async settings(): Promise<AgentConnectSettingsState> {
      const records = await store.list(MAX_CONNECTIONS);
      const live = available();
      return {
        services: live.map(({ server, revision }) => ({ ...describe(server), revision })),
        connections: records.filter(record => record.expiresAt > now()).map(record => ({
          requestId: record.requestId, client: record.client, revision: record.revision ?? 0,
          needs: record.needs, ...project(record, live),
        })),
      };
    },
    async status(secret: string): Promise<AgentConnectStatus> {
      const record = await current(secret);
      return record ? project(record) : { state: 'unpaired' };
    },
    async request(secret: string, client: string, requested?: AgentConnectNeed[]) {
      const needs = requested?.length ? [...new Set(requested)] : undefined;
      const id = digest(secret);
      const record = await store.mutate(records => {
        const time = now();
        for (let i = records.length - 1; i >= 0; i--) if (records[i].expiresAt <= time) records.splice(i, 1);
        const previous = records.find(item => item.id === id);
        if (previous) {
          // Hints never preselect a permission, rename a client or extend a session.
          if (needs) previous.needs = needs;
          return previous;
        }
        if (records.length >= MAX_CONNECTIONS) throw new AgentConnectError(429, '连接过多，请先撤销不用的连接。');
        const next: Connection = { id, requestId: randomUUID(), client, needs, createdAt: new Date(time).toISOString(), expiresAt: time + pendingLifetime };
        records.unshift(next);
        return next;
      });
      return project(record);
    },
    async decide(input: AgentConnectDecision) {
      await store.mutate(records => {
        const index = records.findIndex(item => item.requestId === input.requestId);
        const record = records[index];
        if (!record || record.expiresAt <= now()) throw new AgentConnectError(409, '配对已过期或已撤销，请重新申请。');
        if (input.action === 'revoke') { records.splice(index, 1); return; }
        if (input.action === 'approve' && record.permission) throw new AgentConnectError(409, '此连接已授权，请使用「调整权限」。');
        if (input.action === 'update' && (!record.permission || input.revision !== (record.revision ?? 0))) {
          throw new AgentConnectError(409, '授权已变化，请刷新并重新核对。');
        }
        if (!input.mediaModels && !input.history && !input.chat && !input.services.length) throw new AgentConnectError(400, '请至少选择一项能力。');
        const servers = permitted(input);
        if (new Set(input.services.map(item => item.id)).size !== input.services.length || servers.length !== input.services.length) {
          throw new AgentConnectError(409, '服务配置已变化，请刷新后重新选择。');
        }
        const mode = servers.some(server => server.allowWrite) ? input.mode : 'read';
        record.permission = { mode, mediaModels: input.mediaModels, history: input.history, chat: input.chat, services: input.services };
        record.revision = (record.revision ?? 0) + 1;
        delete record.needs;
        if (input.action === 'approve') record.expiresAt = now() + input.minutes * 60_000;
      });
    },
    async require(secret: string, expected?: { requestId: string; revision: number }) {
      const record = await current(secret);
      if (!record?.permission || (expected && expected.requestId !== record.requestId)) throw missing();
      const revision = record.revision ?? 0;
      if (expected && expected.revision !== revision) {
        throw new AgentConnectError(403, '用户已调整权限，请用 sanmao_platform_status 重新核对。');
      }
      const { mode, mediaModels, history, chat } = record.permission;
      return { requestId: record.requestId, revision, mode, mediaModels, history, chat, servers: permitted(record.permission) };
    },
  };
}

export type AgentConnectAccess = ReturnType<typeof createAgentConnectAccess>;
