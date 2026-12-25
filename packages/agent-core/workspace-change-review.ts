import type { AgentWorkspaceChangeStep } from '../contracts/agent-execution-step';
import {
  AGENT_WORKSPACE_FILE_DIFF_CHARS,
  AGENT_WORKSPACE_TOTAL_DIFF_CHARS,
  sanitizeAgentWorkspaceDiff,
} from '../contracts/agent-execution-step';
import type { AgentProjectWorkspaceSnapshot } from '../contracts/project-terminal';

const MAX_VISIBLE_CHANGES = 100;
const MAX_DIFF_LINES_PER_FILE = 320;
const DIFF_CONTEXT_LINES = 3;

type TextDiff = NonNullable<ReturnType<typeof sanitizeAgentWorkspaceDiff>>;

function textDiff(filePath: string, before: string, after: string): TextDiff | null {
  const beforeLines = before.replace(/\r\n?/gu, '\n').split('\n');
  const afterLines = after.replace(/\r\n?/gu, '\n').split('\n');
  if (beforeLines.length > MAX_DIFF_LINES_PER_FILE || afterLines.length > MAX_DIFF_LINES_PER_FILE) return null;

  const rows = beforeLines.length + 1;
  const columns = afterLines.length + 1;
  const lcs = Array.from({ length: rows }, () => new Uint16Array(columns));
  for (let beforeIndex = beforeLines.length - 1; beforeIndex >= 0; beforeIndex -= 1) {
    for (let afterIndex = afterLines.length - 1; afterIndex >= 0; afterIndex -= 1) {
      lcs[beforeIndex][afterIndex] = beforeLines[beforeIndex] === afterLines[afterIndex]
        ? lcs[beforeIndex + 1][afterIndex + 1] + 1
        : Math.max(lcs[beforeIndex + 1][afterIndex], lcs[beforeIndex][afterIndex + 1]);
    }
  }

  const operations: Array<{ kind: 'equal' | 'added' | 'deleted'; text: string }> = [];
  let beforeIndex = 0;
  let afterIndex = 0;
  while (beforeIndex < beforeLines.length || afterIndex < afterLines.length) {
    if (beforeIndex < beforeLines.length && afterIndex < afterLines.length
      && beforeLines[beforeIndex] === afterLines[afterIndex]) {
      operations.push({ kind: 'equal', text: beforeLines[beforeIndex] });
      beforeIndex += 1;
      afterIndex += 1;
    } else if (afterIndex < afterLines.length && (beforeIndex >= beforeLines.length
      || lcs[beforeIndex][afterIndex + 1] > lcs[beforeIndex + 1][afterIndex])) {
      operations.push({ kind: 'added', text: afterLines[afterIndex] });
      afterIndex += 1;
    } else if (beforeIndex < beforeLines.length) {
      operations.push({ kind: 'deleted', text: beforeLines[beforeIndex] });
      beforeIndex += 1;
    }
  }

  const keep = operations.map(() => false);
  for (let index = 0; index < operations.length; index += 1) {
    if (operations[index].kind === 'equal') continue;
    for (let context = Math.max(0, index - DIFF_CONTEXT_LINES); context <= Math.min(operations.length - 1, index + DIFF_CONTEXT_LINES); context += 1) {
      keep[context] = true;
    }
  }
  if (!keep.some(Boolean)) return null;
  const output = [`--- a/${filePath}`, `+++ b/${filePath}`];
  let omitted = false;
  for (let index = 0; index < operations.length; index += 1) {
    if (!keep[index]) { omitted = true; continue; }
    if (omitted) output.push(' …');
    omitted = false;
    const operation = operations[index];
    output.push(`${operation.kind === 'added' ? '+' : operation.kind === 'deleted' ? '-' : ' '}${operation.text}`);
  }
  const safe = sanitizeAgentWorkspaceDiff(output.join('\n'), filePath);
  if (!safe) return null;
  return { ...safe, truncated: safe.truncated || omitted || output.length > MAX_DIFF_LINES_PER_FILE };
}

export function workspaceChangeReviewStep(
  id: string,
  baseline: AgentProjectWorkspaceSnapshot | null,
  current: AgentProjectWorkspaceSnapshot | null,
  durationMs: number,
  content?: { before?: ReadonlyMap<string, string>; after?: ReadonlyMap<string, string> },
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
  let diffChars = 0;
  let diffsTruncated = false;
  const reviewedChanges = changes.slice(0, MAX_VISIBLE_CHANGES).map((change) => {
    const beforeText = content?.before?.get(change.path);
    const afterText = content?.after?.get(change.path);
    if ((change.change === 'modified' || change.change === 'deleted') && beforeText === undefined) {
      return { ...change, diffUnavailable: 'baseline_not_available' as const };
    }
    if ((change.change === 'added' || change.change === 'modified') && afterText === undefined) {
      return { ...change, diffUnavailable: 'text_not_captured' as const };
    }
    const diff = textDiff(change.path, change.change === 'added' ? '' : beforeText || '', change.change === 'deleted' ? '' : afterText || '');
    if (!diff) return { ...change, diffUnavailable: 'diff_budget_exceeded' as const };
    const remaining = AGENT_WORKSPACE_TOTAL_DIFF_CHARS - diffChars;
    if (remaining <= 0) {
      diffsTruncated = true;
      return { ...change, diffUnavailable: 'diff_budget_exceeded' as const };
    }
    const boundedDiff = diff.diff.slice(0, Math.min(AGENT_WORKSPACE_FILE_DIFF_CHARS, remaining));
    const diffTruncated = diff.truncated || boundedDiff.length < diff.diff.length;
    diffChars += boundedDiff.length;
    diffsTruncated ||= diffTruncated;
    return {
      ...change,
      diff: boundedDiff,
      ...(diffTruncated ? { diffTruncated: true } : {}),
      ...(diff.redacted ? { diffRedacted: true } : {}),
    };
  });
  const complete = baseline.complete && current.complete;
  return {
    ...base,
    kind: 'workspace',
    state: complete ? 'succeeded' : 'unknown',
    coverage: complete ? 'complete' : 'partial',
    ...(!complete ? { reason: 'partial_snapshot' as const } : {}),
    files: reviewedChanges,
    ...(changes.length > MAX_VISIBLE_CHANGES ? { filesTruncated: true } : {}),
    ...(diffsTruncated ? { diffsTruncated: true } : {}),
    totalChanges: changes.length,
  };
}
