import type { McpJobReadback, McpJobReceipt } from '@/packages/contracts/mcp';
import { mcpJobReader } from '@/packages/agent-core/mcp-job';
import { executeMcpTool } from '@/packages/tool-runtime/mcp-executor';
import type { ToolDefinition } from '@/packages/contracts/tool';
import type { AgentApplicationInfrastructure } from './agent-composition';
import type { AgentManagedExecutionControl } from './agent-assistant-runs';
import { applicationJson } from './agent-application-contract';
import { jobReadObservation, originalJobServer, pollMcpJob, readbackInputDigest } from './agent-mcp-job';

type ReadbackPort = Pick<AgentApplicationInfrastructure['mcp'], 'listMcpServers' | 'loadMcpToolRuntime' | 'callMcpTool'
  | 'MCP_CALL_TIMEOUT_MS' | 'MCP_TOOL_MAX_CALLS_PER_TURN' | 'MCP_TURN_TIME_BUDGET_MS' | 'guardMcpServerCall' | 'recordMcpCall'> & {
  allowed: (tool: ToolDefinition, args: Record<string, unknown>) => boolean;
};

/** Restart is a lookup only. No prompt, provider, write arguments or original request are available here. */
export async function resumeMcpJob(proof: McpJobReadback, execution: AgentManagedExecutionControl, port: ReadbackPort) {
  const { signal } = execution;
  const used: { server: string; name: string; readOnly: true; ok: boolean }[] = [];
  const unavailable = () => applicationJson({ ok: true, remoteDelivery: 'unverified', resultState: 'partial', verificationGap: 'unconfirmed',
    message: `外部任务 ${proof.id} 的原连接或只读查询权限暂时不可用。请核对该服务的任务记录，本轮未重新提交。` });
  const original = () => {
    const server = originalJobServer(port.listMcpServers(), proof.serverId, proof.serverConfigDigest);
    if (server && !['filesystem', 'playwright', 'windows-mcp'].includes(server.catalogId || '')) return server;
  };
  signal.throwIfAborted();
  const server = original();
  if (!server) return unavailable();
  const runtime = await port.loadMcpToolRuntime({ servers: [server], signal, cache: false }).catch(() => null);
  signal.throwIfAborted();
  if (!runtime || runtime.issues?.some(issue => issue.serverId === proof.serverId && ['timeout', 'unavailable'].includes(issue.reason))) {
    return applicationJson({ ok: true, remoteDelivery: 'unverified', resultState: 'partial', verificationGap: 'readback', mcpJobPending: true,
      message: `外部任务 ${proof.id} 的查询服务暂时不可用，已保留原任务进度。` });
  }
  const job: McpJobReceipt = { kind: proof.kind, id: proof.id, state: 'pending' };
  const tools = runtime.tools.filter(t => t.source === 'mcp' && t.risk === 'read' && t.enabled !== false
    && t.mcp?.serverId === proof.serverId && t.mcp.readOnly && !t.mcp.blocked);
  const reader = mcpJobReader(job, proof.serverId, tools.flatMap(t => t.mcp ? [{ name: t.name, serverId: proof.serverId,
    operation: t.mcp.toolName, readOnly: true, filesystem: false, schema: t.schema }] : []));
  const tool = tools.find(t => t.name === proof.reader);
  const meta = tool?.mcp;
  if (!tool || !meta || !reader || reader.name !== proof.reader || readbackInputDigest(reader.args) !== proof.inputDigest
    || !port.allowed(tool, reader.args)) return unavailable();
  const deadline = Date.now() + Math.min(120_000, port.MCP_TURN_TIME_BUDGET_MS);
  let lastId: string | undefined;
  const result = await pollMcpJob(job, reader, {
    signal, deadline, remaining: port.MCP_TOOL_MAX_CALLS_PER_TURN, canContinue: () => !signal.aborted,
    read: async call => {
      if (!call.id || call.function.name !== reader.name || call.function.arguments !== JSON.stringify(reader.args)) return [];
      const id = lastId = call.id;
      const checkpoint = { toolCallId: id, toolName: reader.name, inputDigest: proof.inputDigest, replay: 'manual' as const };
      await execution.checkpoint({ checkpoint: { ...checkpoint, phase: 'before_tool', outcome: 'unknown' } });
      signal.throwIfAborted();
      if (Date.now() >= deadline || !original() || !port.allowed(tool, reader.args)) return [];
      const step = { id, kind: 'tool' as const, label: '查询原任务进度', toolName: meta.toolName };
      execution.recordCommandStep?.({ ...step, state: 'running', durationMs: 0 });
      const outcome = await executeMcpTool({ callId: id, server, meta, jobRead: true, args: reader.args, signal, decision: 'call', retry: true,
        timeoutMs: Math.max(1, Math.min(port.MCP_CALL_TIMEOUT_MS, deadline - Date.now())), dependencies: {
          call: port.callMcpTool,
          guard: (target, info, args) => {
            const guard = port.guardMcpServerCall(target, info.toolName, args, { roots: [] });
            return guard.ok && !guard.approval && readbackInputDigest(guard.args) === proof.inputDigest
              ? { ok: true, args: guard.args } : { ok: false, error: '原查询权限或参数已变化，已停止。' };
          },
          onAudit: ({ allowed, ok, durationMs }) => port.recordMcpCall({ serverId: server.id, serverName: server.name,
            tool: meta.toolName, risk: 'read', decision: 'call', allowed, ok, durationMs, summary: '核对原任务进度' }),
        } });
      signal.throwIfAborted();
      used.push({ server: server.name, name: meta.toolName, readOnly: true, ok: outcome.ok });
      execution.recordCommandStep?.({ ...step, state: outcome.ok ? 'succeeded' : 'failed', durationMs: outcome.durationMs });
      await execution.checkpoint({ completedToolCall: outcome.ok, jobRead: jobReadObservation(id, [outcome.message]), checkpoint: {
        ...checkpoint, phase: 'after_tool', outcome: outcome.ok ? 'completed' : 'failed',
      } });
      return [outcome.message];
    },
  });
  if (lastId) await execution.saveVerificationSummary?.({ passed: [], pending: [], pendingRetests: 0,
    pendingReadbacks: Number(result.verificationGap === 'readback'), verifiedReadbacks: Number(!result.verificationGap),
    unconfirmed: result.verificationGap === 'unconfirmed' }, lastId);
  return applicationJson({ ok: true, message: result.message, remoteDelivery: result.remoteDelivery, mcpTools: used, toolTrace: result.trace, deliverable: 'TEXT',
    ...(result.verificationGap ? { resultState: 'partial', verificationGap: result.verificationGap } : {}),
    ...(result.pending ? { mcpJobPending: true } : {}) });
}
