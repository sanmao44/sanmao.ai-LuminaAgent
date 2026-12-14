import { randomUUID, createHash } from 'node:crypto';
import type { AgentRemoteDelivery } from '@/packages/contracts/agent';
import { setTimeout as delay } from 'node:timers/promises';
import type { McpServerConfig, McpJobReadback, McpJobReceipt } from '@/packages/contracts/mcp';
import type { AgentVerificationGap, AgentVerificationTarget } from '@/packages/contracts/agent-plan';
import { observedMcpJob, mcpJobReader } from '@/packages/agent-core/mcp-job';
import { MCP_JOB_READ, type ToolLoopMessage, type ToolLoopTraceStep } from '@/packages/tool-runtime/tool-loop';
import { transientToolReadFailure, type ToolRuntimeCall } from '@/packages/tool-runtime/runtime';

/** Bind private approvals and readbacks without copying endpoint credentials. */
export function approvalServerDigest(server: McpServerConfig) {
  return createHash('sha256').update(JSON.stringify(server)).digest('hex');
}

export function originalJobServer(servers: readonly McpServerConfig[], serverId: string, digest?: string) {
  const matches = servers.filter(server => server.id === serverId && server.enabled);
  if (matches.length === 1 && digest && approvalServerDigest(matches[0]) === digest) return matches[0];
}

type JobResult = { message: string; remoteDelivery?: AgentRemoteDelivery; pending?: true; verificationGap?: AgentVerificationGap; trace: ToolLoopTraceStep[] };

type JobPoll = {
  signal?: AbortSignal;
  remaining: number;
  deadline?: number;
  now?: () => number;
  canContinue: () => boolean;
  read: (call: ToolRuntimeCall) => Promise<readonly ToolLoopMessage[]>;
  progress?: (message: string) => void;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

function receiptFor(id: string | undefined, results: readonly ToolLoopMessage[]) {
  const matches = results.filter(item => id && item.role === 'tool' && item.tool_call_id === id);
  return matches.length === 1 ? observedMcpJob(matches[0].content) : undefined;
}

/** Private checkpoint decision, never taken from a model field or an error string. */
export function jobReadObservation(id: string | undefined, results: readonly ToolLoopMessage[]) {
  if (transientToolReadFailure(id, results)) return 'retryable' as const;
  return results.length === 1 ? receiptFor(id, results) : undefined;
}

export function readbackInputDigest(args: Record<string, unknown>) {
  return createHash('sha256').update(JSON.stringify(args)).digest('hex');
}

/** Use the caller's normal authorized tool path. This boundary has no write or provider port. */
export async function verifyMcpJob(input: JobPoll & {
  calls: readonly { id?: string; name: string }[];
  receipts: readonly ToolLoopMessage[];
  tools: readonly AgentVerificationTarget[];
  serverDigest?: (id: string) => string | undefined;
  onAccepted?: (proof: McpJobReadback, lastId: string) => Promise<void>;
}): Promise<JobResult | undefined> {
  const writes = input.calls.filter(call => !input.tools.find(tool => tool.name === call.name)?.readOnly);
  const submission = writes.find(call => receiptFor(call.id, input.receipts));
  if (!submission) return;
  const targets = input.tools.filter(tool => tool.name === submission.name && !tool.readOnly && !tool.filesystem);
  const job = receiptFor(submission.id, input.receipts);
  if (!job || targets.length !== 1 || writes.length !== 1 || input.calls.length !== input.receipts.length
    || new Set(input.calls.map(call => call.id)).size !== input.calls.length || input.calls.some(call => {
      const matches = input.receipts.filter(item => call.id && item.role === 'tool' && item.tool_call_id === call.id);
      try { return matches.length !== 1 || JSON.parse(String(matches[0].content))?.ok !== true; } catch { return true; }
    })) return { message: '外部操作的回执不完整或存在多个写入，无法单独确认交付。', remoteDelivery: 'unverified', verificationGap: 'unconfirmed', trace: [] };
  const reader = mcpJobReader(job, targets[0].serverId, input.tools);
  input.signal?.throwIfAborted();
  if (job.state === 'pending' && reader && input.onAccepted && submission.id && input.calls.at(-1) === submission) {
    const serverId = targets[0].serverId;
    const serverConfigDigest = input.serverDigest?.(serverId);
    if (serverConfigDigest) await input.onAccepted({ serverId, serverConfigDigest, reader: reader.name,
      inputDigest: readbackInputDigest(reader.args), kind: job.kind, id: job.id }, submission.id);
  }
  return pollMcpJob(job, reader, input);
}

export async function pollMcpJob(job: McpJobReceipt, reader: ReturnType<typeof mcpJobReader>, input: JobPoll): Promise<JobResult> {
  const trace: ToolLoopTraceStep[] = [];
  const incomplete = (message: string, verificationGap: AgentVerificationGap = 'unconfirmed'): JobResult => ({
    message: `${message} 本轮没有重复提交，请先核对原任务记录。`, remoteDelivery: 'unverified', verificationGap, trace,
  });
  const now = input.now ?? Date.now;
  const deadline = Math.min(input.deadline ?? Infinity, now() + 120_000);
  const wait = input.wait ?? ((ms, signal) => delay(ms, undefined, { signal }));
  const limit = Math.min(12, input.remaining);
  const label = `外部任务 ${job.id}`;
  let current = job;
  let consecutiveDisconnects = 0;
  for (let i = 0; ; i++) {
    input.signal?.throwIfAborted();
    if (current.state === 'failed') return incomplete(`${label}返回失败或取消状态。`, 'tool_incomplete');
    if (current.state === 'completed' && current.output) {
      return { message: `${label}已返回成果链接，任务编号与完成状态已核对。\n\n[打开远端成果](${current.output})\n\n未下载到本机，尚未检查文件内容或画面质量。`, remoteDelivery: 'link_only', trace };
    }
    if (!reader) return incomplete(`${label}已受理，当前没有唯一可用且已授权的只读查询工具。`);
    const backoff = i === 0 ? 0 : Math.min(12_000, 800 * 2 ** (i - 1));
    if (i >= limit || now() + backoff >= deadline || !input.canContinue()) {
      if (current.state === 'completed') return incomplete(`${label}已结束，但没有可核验的成果链接。`, 'readback');
      return { ...incomplete(`${label}已受理，本轮查询时间或次数已用完，尚未收到最终成果。`, 'readback'), pending: true };
    }
    input.progress?.(consecutiveDisconnects ? `查询连接中断，正在重连原任务（${i + 1}/${limit}）…`
      : `外部服务已受理，正在查询原任务进度（${i + 1}/${limit}）…`);
    if (backoff) {
      try { await wait(backoff, input.signal); }
      catch (error) { input.signal?.throwIfAborted(); throw error; }
    }
    input.signal?.throwIfAborted();
    if (now() >= deadline || !input.canContinue()) return { ...incomplete(`${label}已受理，本轮核验时间已用完。`, 'readback'), pending: true };
    const id = `verify_${randomUUID()}`;
    const startedAt = now();
    let results: readonly ToolLoopMessage[];
    try {
      results = await input.read({ id, [MCP_JOB_READ]: job.id, function: { name: reader.name, arguments: JSON.stringify(reader.args) } });
    } catch {
      input.signal?.throwIfAborted();
      trace.push({ step: i, calls: [reader.name], durationMs: now() - startedAt, continued: false });
      return incomplete(`${label}已受理，查询连接中断，未取得最终回执。`);
    }
    input.signal?.throwIfAborted();
    const observed = jobReadObservation(id, results);
    if (observed === 'retryable') {
      const retry = ++consecutiveDisconnects < 3 && i + 1 < limit && now() < deadline && input.canContinue();
      trace.push({ step: i, calls: [reader.name], durationMs: now() - startedAt, continued: retry });
      if (retry) continue;
      return { ...incomplete(`${label}已受理，进度查询暂时无法连接。`, 'readback'), pending: true };
    }
    consecutiveDisconnects = 0;
    const matching = observed?.kind === job.kind && observed.id === job.id;
    trace.push({ step: i, calls: [reader.name], durationMs: now() - startedAt, continued: matching && observed.state === 'pending' });
    if (!matching) {
      return incomplete(`${label}已受理，但查询没有返回与原任务一致的有效回执。`);
    }
    current = observed;
    if (current.state === 'completed' && !current.output) return incomplete(`${label}已结束，但没有可核验的成果链接。`, 'readback');
  }
}
