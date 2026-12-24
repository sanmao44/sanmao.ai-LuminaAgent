import { AGENT_EXECUTION_OUTPUT_CHARS, AGENT_EXECUTION_STEP_LIMIT, AGENT_FILE_OPERATION_DIFF_CHARS, isAgentCommandStep, sanitizeAgentWorkspaceDiff, type AgentExecutionStep, type AgentFileOperationName, type AgentFileOperationReceipt, type AgentFilesystemReadReceipt } from '@/packages/contracts/agent-execution-step';
import type { AgentCommandStep } from '@/packages/contracts/local-command';
import { AGENT_DELEGATION_TASK_MAX_CHARS, AGENT_REVIEW_MAX_FINDING_CHARS } from '@/packages/contracts/agent-parallel-review';

const states = new Set<AgentCommandStep['state']>(['running', 'succeeded', 'failed', 'timed_out', 'cancelled', 'unknown']);
const MAX_STORED_COMMAND_ARGUMENT_CHARS = 2_048;
const previewPath = /^\/api\/storage\/file\?name=[\w.-]{1,180}\.(?:png|jpe?g|webp|gif)$/iu;
const fileOperations = new Set<AgentFileOperationName>(['write_file', 'edit_file', 'create_directory', 'move_file']);
const fileVerifications = new Set<AgentFileOperationReceipt['verification']>(['not_verified', 'tool_reported_success', 'readback_verified', 'move_verified', 'preview_only']);

type StoredFields = Partial<AgentCommandStep> & Record<string, unknown>;

function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function readFilesystemWrite(value: unknown): AgentFileOperationReceipt | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const operation = raw.operation;
  if (typeof operation !== 'string' || !fileOperations.has(operation as AgentFileOperationName)
    || (raw.mode !== 'mutation' && raw.mode !== 'preview')
    || (raw.status !== 'succeeded' && raw.status !== 'failed')
    || typeof raw.verification !== 'string' || !fileVerifications.has(raw.verification as AgentFileOperationReceipt['verification'])
    || !Array.isArray(raw.paths)) return undefined;
  const expectedRoles = operation === 'move_file' ? ['source', 'destination'] : ['target'];
  if (raw.paths.length !== expectedRoles.length) return undefined;
  const paths: AgentFileOperationReceipt['paths'] = [];
  for (let index = 0; index < raw.paths.length; index += 1) {
    const item = raw.paths[index];
    if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
    const path = item as Record<string, unknown>;
    if (path.role !== expectedRoles[index] || typeof path.path !== 'string' || typeof path.rootLabel !== 'string') return undefined;
    const normalizedPath = path.path.replace(/\\/gu, '/');
    if (!normalizedPath || normalizedPath.length > 640 || normalizedPath.startsWith('/') || /^[a-z]:/iu.test(normalizedPath)
      || normalizedPath.split('/').some((segment) => segment === '..') || /[\u0000-\u001f]/u.test(normalizedPath)) return undefined;
    const rootLabel = path.rootLabel;
    if (!rootLabel || rootLabel.length > 100 || /[\\/\u0000-\u001f]/u.test(rootLabel) || rootLabel === '..') return undefined;
    paths.push({ role: expectedRoles[index] as AgentFileOperationReceipt['paths'][number]['role'], path: normalizedPath, rootLabel });
  }
  let diff: string | undefined;
  let diffTruncated = raw.diffTruncated === true;
  if (typeof raw.diff === 'string' && raw.diff.length) {
    const lines = raw.diff.replace(/\r\n?/gu, '\n').split('\n');
    const displayPath = `${paths[0].rootLabel}/${paths[0].path}`;
    for (let index = 0; index < Math.min(2, lines.length); index += 1) {
      if (/^(?:---|\+\+\+)\s/u.test(lines[index])) lines[index] = `${lines[index].slice(0, 3)} ${displayPath}`;
    }
    const normalizedDiff = lines.join('\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/gu, '');
    diffTruncated ||= normalizedDiff.length > AGENT_FILE_OPERATION_DIFF_CHARS;
    diff = normalizedDiff.slice(0, AGENT_FILE_OPERATION_DIFF_CHARS);
  }
  return {
    operation: operation as AgentFileOperationName,
    mode: raw.mode,
    status: raw.status,
    paths,
    verification: raw.verification as AgentFileOperationReceipt['verification'],
    ...(diff ? { diff, ...(diffTruncated ? { diffTruncated: true } : {}) } : {}),
  };
}

function readFilesystemRead(value: unknown): AgentFilesystemReadReceipt | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const source = raw.path;
  if (raw.status !== 'succeeded' || typeof raw.content_digest_recorded !== 'boolean'
    || !source || typeof source !== 'object' || Array.isArray(source)) return undefined;
  const filePath = source as Record<string, unknown>;
  if (filePath.role !== 'target' || typeof filePath.path !== 'string' || typeof filePath.rootLabel !== 'string') return undefined;
  const normalizedPath = filePath.path.replace(/\\/gu, '/');
  const rootLabel = filePath.rootLabel;
  if (!normalizedPath || normalizedPath.length > 640 || normalizedPath.startsWith('/') || /^[a-z]:/iu.test(normalizedPath)
    || normalizedPath.split('/').some((segment) => segment === '..') || /[\u0000-\u001f]/u.test(normalizedPath)
    || !rootLabel || rootLabel.length > 100 || /[\\/\u0000-\u001f]/u.test(rootLabel) || rootLabel === '..') return undefined;
  return {
    path: { role: 'target', path: normalizedPath, rootLabel },
    status: 'succeeded',
    content_digest_recorded: raw.content_digest_recorded,
  };
}

function readStep(raw: unknown, live: boolean): AgentExecutionStep | null {
  if (!raw || typeof raw !== 'object') return null;
  const step = raw as StoredFields;
  if (typeof step.id !== 'string' || typeof step.label !== 'string' || !step.state || !states.has(step.state)) return null;
  const base = {
    id: step.id.slice(0, 160), label: step.label.slice(0, 120),
    state: step.state === 'running' && !live ? 'unknown' as const : step.state,
    durationMs: typeof step.durationMs === 'number' && Number.isFinite(step.durationMs) ? Math.max(0, step.durationMs) : 0,
  };
  const kind = (raw as { kind?: unknown }).kind;
  if (kind === 'image' && typeof step.toolName === 'string' && integer(step.imageCount, 0, 4)) {
    const previewUrls = Array.isArray(step.previewUrls)
      ? step.previewUrls.filter((url): url is string => typeof url === 'string' && previewPath.test(url)).slice(0, step.imageCount)
      : [];
    return { ...base, kind, toolName: step.toolName.slice(0, 180), imageCount: step.imageCount, previewUrls,
      modelInput: step.modelInput === 'received' ? 'received' : step.modelInput === 'pending' && live ? 'pending' : 'unavailable' };
  }
  if (kind === 'delegation' && typeof step.parentRunId === 'string' && typeof step.modelId === 'string' && integer(step.index, 1, 2)) {
    return { ...base, kind, parentRunId: step.parentRunId.slice(0, 120), modelId: step.modelId.slice(0, 180),
      index: step.index, totalTokens: integer(step.totalTokens, 0) ? step.totalTokens : null,
      ...(typeof step.task === 'string' ? { task: step.task.slice(0, AGENT_DELEGATION_TASK_MAX_CHARS) } : {}),
      ...(integer(step.modelCalls, 0, 128) ? { modelCalls: step.modelCalls } : {}),
      toolCalls: integer(step.toolCalls, 0, 64) ? step.toolCalls : 0,
      ...(base.state === 'succeeded' && typeof step.finding === 'string' ? { finding: step.finding.slice(0, AGENT_REVIEW_MAX_FINDING_CHARS) } : {}) };
  }
  if (kind === 'workspace' && (step.coverage === 'complete' || step.coverage === 'partial' || step.coverage === 'unavailable')
    && Array.isArray(step.files) && integer(step.totalChanges, 0)) {
    const files: Extract<AgentExecutionStep, { kind: 'workspace' }>['files'] = [];
    for (const rawFile of step.files.slice(0, 100)) {
      if (!rawFile || typeof rawFile !== 'object' || Array.isArray(rawFile)) continue;
      const file = rawFile as Record<string, unknown>;
      if (typeof file.path !== 'string' || !file.path || file.path.length > 640
        || file.path.startsWith('/') || /^[a-z]:/iu.test(file.path)
        || file.path.replace(/\\/gu, '/').split('/').some((part) => part === '..')
        || /[\u0000-\u001f]/u.test(file.path)
        || (file.change !== 'added' && file.change !== 'modified' && file.change !== 'deleted')) continue;
      const filePath = file.path.replace(/\\/gu, '/');
      const diff = sanitizeAgentWorkspaceDiff(file.diff, filePath);
      const diffUnavailable = file.diffUnavailable === 'baseline_not_available' || file.diffUnavailable === 'text_not_captured'
        || file.diffUnavailable === 'diff_budget_exceeded' ? file.diffUnavailable : undefined;
      files.push({
        path: filePath,
        change: file.change,
        ...(diff ? { diff: diff.diff, ...(diff.truncated || file.diffTruncated === true ? { diffTruncated: true } : {}), ...(diff.redacted || file.diffRedacted === true ? { diffRedacted: true } : {}) } : {}),
        ...(!diff && diffUnavailable ? { diffUnavailable } : {}),
      });
    }
    const reason = step.reason === 'partial_snapshot' || step.reason === 'baseline_unavailable' || step.reason === 'final_snapshot_unavailable'
      ? step.reason : undefined;
    return { ...base, kind, coverage: step.coverage, ...(reason ? { reason } : {}), files,
      ...(step.filesTruncated === true || step.totalChanges > files.length ? { filesTruncated: true } : {}),
      ...(step.diffsTruncated === true ? { diffsTruncated: true } : {}), totalChanges: step.totalChanges };
  }
  if (kind === 'tool' && typeof step.toolName === 'string') {
    const outcome = step.outcome;
    const filesystemWrite = readFilesystemWrite(step.filesystemWrite);
    const filesystemReadReceipt = ['read_file', 'read_text_file'].includes(step.toolName)
      ? readFilesystemRead(step.filesystemReadReceipt) : undefined;
    const executor = ['browser', 'web_search', 'mcp', 'tool'].includes(String(step.executor))
      ? step.executor as Extract<AgentExecutionStep, { kind: 'tool' }>['executor'] : undefined;
    const safeText = (value: unknown, limit: number) => typeof value === 'string'
      ? value.replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, limit) || undefined
      : undefined;
    return { ...base, kind, toolName: step.toolName.slice(0, 180),
      ...(executor ? { executor } : {}),
      ...(safeText(step.service, 100) ? { service: safeText(step.service, 100) } : {}),
      ...(safeText(step.actionLabel, 140) ? { actionLabel: safeText(step.actionLabel, 140) } : {}),
      ...(safeText(step.resultSummary, 240) ? { resultSummary: safeText(step.resultSummary, 240) } : {}),
      ...(outcome === 'denied' || outcome === 'approval' || outcome === 'stalled' ? { outcome } : {}),
      ...(filesystemWrite ? { filesystemWrite } : {}), ...(filesystemReadReceipt ? { filesystemReadReceipt } : {}) };
  }
  if (kind === 'omitted' && integer(step.count, 1)) return { ...base, kind, count: step.count };
  if ((kind !== undefined && kind !== 'file') || typeof step.directory !== 'string' || typeof step.executable !== 'string'
    || !Array.isArray(step.args) || !step.args.every((arg) => typeof arg === 'string')) return null;
  const stdout = typeof step.stdout === 'string' ? step.stdout : '';
  const stderr = typeof step.stderr === 'string' ? step.stderr : '';
  return {
    ...base, directory: step.directory.slice(0, 640),
    ...(kind === 'file' ? { kind } : {}),
    ...(typeof step.agentRunId === 'string' && /^[A-Za-z0-9_-]{6,64}$/u.test(step.agentRunId) ? { agentRunId: step.agentRunId } : {}),
    ...(typeof step.started === 'boolean' ? { started: step.started } : {}),
    executable: step.executable.slice(0, 120), args: step.args.slice(0, 16).map((arg: string) => arg.slice(0, MAX_STORED_COMMAND_ARGUMENT_CHARS)),
    exitCode: typeof step.exitCode === 'number' && Number.isInteger(step.exitCode) ? step.exitCode : null,
    stdout: stdout.slice(0, AGENT_EXECUTION_OUTPUT_CHARS), stderr: stderr.slice(0, AGENT_EXECUTION_OUTPUT_CHARS),
    outputTruncated: step.outputTruncated === true || stdout.length > AGENT_EXECUTION_OUTPUT_CHARS || stderr.length > AGENT_EXECUTION_OUTPUT_CHARS,
    ...(step.args.length > 16 || step.args.some((arg) => arg.length > MAX_STORED_COMMAND_ARGUMENT_CHARS) || step.argumentsTruncated === true ? { argumentsTruncated: true } : {}),
    ...(typeof step.error === 'string' ? { error: step.error.slice(0, 320) } : {}),
  };
}

/** A non-zero exit is a settled local run, unlike an unconfirmed outcome. */
export function hasProjectCommandExit(value: unknown): boolean {
  const steps = readCommandSteps(value).filter((step) => isAgentCommandStep(step) && step.kind !== 'file').filter(isAgentCommandStep);
  return steps.length > 0 && steps.every((step) => (step.state === 'succeeded' || step.state === 'failed') && step.exitCode !== null);
}

export function readCommandSteps(value: unknown, live = false): AgentExecutionStep[] {
  if (!Array.isArray(value)) return [];
  const steps: AgentExecutionStep[] = [];
  let omitted = 0;
  for (const raw of value) {
    const step = readStep(raw, live);
    if (!step) continue;
    if (step.kind === 'omitted') omitted += step.count;
    else if (steps.length < AGENT_EXECUTION_STEP_LIMIT) steps.push(step);
    else omitted += 1;
  }
  if (omitted) steps.push({ kind: 'omitted', id: 'omitted-execution-steps', label: '部分步骤未保留', state: 'unknown', durationMs: 0, count: omitted });
  return steps;
}

/** Merge approval deltas by identity. A delayed live update cannot undo an observed exit. */
export function mergeCommandSteps(previous: unknown, next: unknown): AgentExecutionStep[] {
  const merged = new Map(readCommandSteps(previous).map((step) => [step.id, step]));
  for (const step of readCommandSteps(next, true)) {
    const prior = merged.get(step.id);
    if (step.state === 'running' && prior && prior.state !== 'unknown') continue;
    merged.set(step.id, step.kind === 'omitted' && prior?.kind === 'omitted' ? { ...step, count: prior.count + step.count } : step);
  }
  return readCommandSteps([...merged.values()]);
}
