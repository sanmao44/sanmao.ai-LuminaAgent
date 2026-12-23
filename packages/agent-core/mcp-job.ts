import type { AgentAssistantRunCheckpoint } from '../contracts/agent';
import { readMcpJobReceipt, type McpJobReadback, type McpJobReceipt } from '../contracts/mcp';
import type { AgentVerificationTarget } from '../contracts/agent-plan';

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/** Only the runtime envelope can establish a job. Ignore user/model text and nested tool output. */
export function observedMcpJob(content: unknown) {
  if (typeof content !== 'string') return;
  try {
    const receipt: unknown = JSON.parse(content);
    if (!record(receipt) || receipt.ok !== true || !record(receipt.job)) return;
    const { kind, id, state, output } = receipt.job;
    if (kind !== 'job' && kind !== 'task' && kind !== 'generation') return;
    return readMcpJobReceipt({ [`${kind}_id`]: id, status: state, output_url: output });
  } catch { return; }
}

/** The only automatic action after submission is a single unambiguous, schema-bound read. */
export function mcpJobReader(job: McpJobReceipt, serverId: string, tools: readonly AgentVerificationTarget[]) {
  const candidates = tools.flatMap(tool => {
    if (tool.serverId !== serverId || !tool.readOnly || tool.filesystem || !tool.schema) return [];
    const op = tool.operation.replace(/([a-z])([A-Z])/gu, '$1_$2').toLowerCase();
    if (!/^(?:(?:get|check|fetch|read|query|poll)_(?:(?:job|task|generation)_)?(?:status|result)|(?:job|task|generation)_status)$/u.test(op)) return [];
    const kind = /(?:^|_)(job|task|generation)_/u.exec(op)?.[1];
    if (kind && kind !== job.kind) return [];
    const { type, properties, required } = tool.schema;
    if (type !== 'object' || !record(properties) || !Array.isArray(required) || required.length !== 1
      || ['oneOf', 'allOf', 'anyOf', '$ref', 'if', 'dependentRequired'].some(key => key in tool.schema!)) return [];
    const [key] = required;
    if (typeof key !== 'string' || ![`${job.kind}_id`, `${job.kind}Id`].includes(key)) return [];
    const field = properties[key];
    if (!record(field) || (typeof job.id === 'string' ? field.type !== 'string' : !['integer', 'number'].includes(String(field.type)))) return [];
    if (Object.keys(field).some(k => !['type', 'description', 'title'].includes(k))) return [];
    return [{ name: tool.name, args: { [key]: job.id } }];
  });
  if (candidates.length === 1 && tools.filter(t => t.name === candidates[0].name).length === 1) return candidates[0];
}

/** Compare two validated reads without depending on serialization order. */
export function sameMcpJob(a?: McpJobReadback, b?: McpJobReadback) {
  return a && b ? a.kind === b.kind && a.id === b.id && a.reader === b.reader && a.inputDigest === b.inputDigest
    && a.serverId === b.serverId && a.serverConfigDigest === b.serverConfigDigest : a === b;
}

/** A restart may only continue the exact pending status read. A new action invalidates the proof. */
export function mcpJobAtCheckpoint(record: {
  requestReplaySafe?: boolean;
  savedMcpJob?: McpJobReadback & { sequence: number; retryableRead?: boolean };
  checkpoint?: AgentAssistantRunCheckpoint;
}): McpJobReadback | undefined {
  const { savedMcpJob: proof, checkpoint } = record;
  if (!proof || !checkpoint || record.requestReplaySafe !== false || proof.sequence !== checkpoint.sequence
    || checkpoint.replay !== 'manual' || !Number.isSafeInteger(proof.sequence) || proof.sequence < 1
    || !(checkpoint.phase === 'after_tool' && checkpoint.outcome === 'completed'
      || (checkpoint.phase === 'before_tool' && checkpoint.outcome === 'unknown'
        || checkpoint.phase === 'after_tool' && checkpoint.outcome === 'failed' && proof.retryableRead === true)
        && checkpoint.toolName === proof.reader && checkpoint.inputDigest === proof.inputDigest)) return;
  const { serverId, serverConfigDigest, reader, inputDigest, kind, id } = proof;
  if (typeof reader !== 'string' || typeof serverId !== 'string' || !/^[\w.-]{1,128}$/u.test(reader)
    || !/^[\w.-]{1,128}$/u.test(serverId) || ![inputDigest, serverConfigDigest].every(v => typeof v === 'string' && /^[a-f0-9]{64}$/u.test(v))
    || !['job', 'task', 'generation'].includes(kind) || !readMcpJobReceipt({ [`${kind}_id`]: id, status: 'pending' })) return;
  return { serverId, serverConfigDigest, reader, inputDigest, kind, id };
}
