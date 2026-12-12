/** Private, bounded context carried only with a managed AgentRun checkpoint. */
export const AGENT_CONTEXT_COMPACTION_SUMMARY_MAX_CHARS = 6_000;

export type AgentContextCompactionSnapshot = {
  version: 1;
  historyDigest: string;
  summary: string;
  checkpointSequence: number;
};

export function isAgentContextCompactionSnapshot(value: unknown): value is AgentContextCompactionSnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return candidate.version === 1
    && typeof candidate.historyDigest === 'string'
    && /^[a-f0-9]{64}$/u.test(candidate.historyDigest)
    && typeof candidate.summary === 'string'
    && candidate.summary.trim().length > 0
    && candidate.summary.length <= AGENT_CONTEXT_COMPACTION_SUMMARY_MAX_CHARS
    && Number.isInteger(candidate.checkpointSequence)
    && Number(candidate.checkpointSequence) >= 0
    && Object.keys(candidate).every((key) => ['version', 'historyDigest', 'summary', 'checkpointSequence'].includes(key));
}