import type { AgentWorkspaceChangeStep } from '../contracts/agent-execution-step';
import type { AgentProjectWorkspaceSnapshot } from '../contracts/project-terminal';

const MAX_VISIBLE_CHANGES = 100;

export function workspaceChangeReviewStep(
  id: string,
  baseline: AgentProjectWorkspaceSnapshot | null,
  current: AgentProjectWorkspaceSnapshot | null,
  durationMs: number,
): AgentWorkspaceChangeStep {
  const base = { id, label: '工作区变更核对', durationMs: Math.max(0, Math.round(durationMs)) };
  if (!baseline) {
    return { ...base, kind: 'workspace', state: 'unknown', coverage: 'unavailable', reason: 'baseline_unavailable', files: [], totalChanges: 0 };
  }
  if (!current || current.directoryKey !== baseline.directoryKey) {
    return { ...base, kind: 'workspace', state: 'unknown', coverage: 'unavailable', reason: 'final_snapshot_unavailable', files: [], totalChanges: 0 };
  }

  const before = new Map(baseline.files.map((file) => [file.path, file]));
  const after = new Map(current.files.map((file) => [file.path, file]));
  const changes: AgentWorkspaceChangeStep['files'] = [];
  for (const [filePath, file] of after) {
    const previous = before.get(filePath);
    if (!previous) changes.push({ path: filePath, change: 'added' });
    else if (previous.digest !== file.digest || previous.size !== file.size) changes.push({ path: filePath, change: 'modified' });
  }
  for (const filePath of before.keys()) {
    if (!after.has(filePath)) changes.push({ path: filePath, change: 'deleted' });
  }
  changes.sort((left, right) => left.path.localeCompare(right.path));
  const complete = baseline.complete && current.complete;
  return {
    ...base,
    kind: 'workspace',
    state: complete ? 'succeeded' : 'unknown',
    coverage: complete ? 'complete' : 'partial',
    ...(!complete ? { reason: 'partial_snapshot' as const } : {}),
    files: changes.slice(0, MAX_VISIBLE_CHANGES),
    ...(changes.length > MAX_VISIBLE_CHANGES ? { filesTruncated: true } : {}),
    totalChanges: changes.length,
  };
}
