import type {
  AgentAssistantProjectMutationFingerprint,
  AgentAssistantProjectReadbackTarget,
  AgentAssistantToolRecoveryReceipt,
} from '../contracts/agent-recovery';
import {
  AGENT_ASSISTANT_PROJECT_MUTATION_FINGERPRINT_LIMIT,
  AGENT_ASSISTANT_RECOVERY_RECEIPT_LIMIT,
} from '../contracts/agent-recovery';
import { AGENT_PROJECT_TERMINAL_EXIT_NONZERO, type AgentProjectFailureKind, type ProjectTerminalObservation } from '../contracts/project-terminal';
import { readAgentProjectWorktreeIdentity } from '../contracts/project-worktree';

const DIGEST = /^[a-f0-9]{64}$/u;
const TOOL_NAME = /^[A-Za-z0-9_.:-]{1,180}$/u;
const PRIVATE_LINE = /(?:\bauthorization\b|\b(?:set-)?cookie\b|\bbearer\b|api[_ -]?key|(?:access|refresh|session)?[_ -]?token|password|passwd|secret|private[ _-]?key|credential|SANMAO_ADMIN|\.env\b|BEGIN .*PRIVATE KEY)/iu;
const TOKEN = /\b(?:sk-[\w-]{12,}|gh[pousr]_[\w]{12,}|github_pat_[\w]{12,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})\b/u;
const FAILURE_KINDS = new Set<AgentProjectFailureKind>([
  'missing_dependency', 'missing_executable', 'syntax_error', 'type_error', 'test_failure',
  'permission_failure', 'environment_failure', 'unknown',
]);
const MUTATIONS = new Set(['create', 'create_tree', 'edit']);
const OPERATIONS = new Set(['list', 'read', 'search', 'create', 'create_tree', 'edit']);
const PROJECT_PATH_PART = /[<>:"|?*\u0000-\u001f]/u;

function safeText(value: unknown, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || PRIVATE_LINE.test(value) || TOKEN.test(value)) return undefined;
  const text = value
    .replace(/(?:[a-z]:\\|\\\\|\/)[^\s"'<>|]+/giu, '[路径已隐藏]')
    .replace(/[\u0000-\u001f\u007f]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return text && text.length <= limit ? text : undefined;
}

function safeRelativePath(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 640 || value.startsWith('/') || /^[a-z]:/iu.test(value)) return undefined;
  const normalized = value.replace(/\\/gu, '/');
  const segments = normalized.split('/');
  if (!segments.every((part) => part && part !== '.' && part !== '..' && !PROJECT_PATH_PART.test(part))) return undefined;
  if (segments.some((part) => /^(?:\.env(?:\.|$)|\.git$|id_rsa|id_ed25519|credentials?\b|secrets?\b)/iu.test(part))) return undefined;
  return normalized;
}

function readObservation(value: unknown): ProjectTerminalObservation | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const observation: ProjectTerminalObservation = {};
  if (Array.isArray(raw.markers)) observation.markers = raw.markers.filter((item): item is string =>
    typeof item === 'string' && /^[a-zA-Z0-9_.-]{1,40}$/u.test(item)).slice(0, 20);
  if (Array.isArray(raw.scripts)) observation.scripts = raw.scripts.filter((item): item is string =>
    typeof item === 'string' && /^[a-zA-Z0-9_.:-]{1,48}$/u.test(item)).slice(0, 20);
  if (typeof raw.version === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,5}$/u.test(raw.version)) observation.version = raw.version;
  if (raw.tests && typeof raw.tests === 'object' && !Array.isArray(raw.tests)) {
    const tests = raw.tests as Record<string, unknown>;
    if (['total', 'passed', 'failed'].every((key) => Number.isSafeInteger(tests[key]) && Number(tests[key]) >= 0)) {
      const total = Number(tests.total), passed = Number(tests.passed), failed = Number(tests.failed);
      if (passed + failed <= total) observation.tests = { total, passed, failed };
    }
  }
  return Object.keys(observation).length ? observation : undefined;
}

export function createAgentAssistantToolRecoveryReceipt(input: Omit<AgentAssistantToolRecoveryReceipt, 'sequence'>): AgentAssistantToolRecoveryReceipt | undefined {
  return readAgentAssistantToolRecoveryReceipt({ ...input, sequence: 1 });
}

export function readAgentAssistantToolRecoveryReceipt(value: unknown): AgentAssistantToolRecoveryReceipt | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (!Number.isSafeInteger(raw.sequence) || Number(raw.sequence) < 1
    || typeof raw.callId !== 'string' || !/^[A-Za-z0-9_.:-]{1,180}$/u.test(raw.callId)
    || typeof raw.toolName !== 'string' || !TOOL_NAME.test(raw.toolName)
    || typeof raw.inputDigest !== 'string' || !DIGEST.test(raw.inputDigest)
    || (raw.mutationDigest !== undefined && (typeof raw.mutationDigest !== 'string' || !DIGEST.test(raw.mutationDigest)))
    || typeof raw.outputDigest !== 'string' || !DIGEST.test(raw.outputDigest)
    || !['completed', 'failed', 'deferred', 'unknown'].includes(String(raw.outcome))
    || !['safe', 'unsafe', 'manual'].includes(String(raw.replay))) return undefined;

  let projectResult: AgentAssistantToolRecoveryReceipt['projectResult'];
  if (raw.projectResult !== undefined) {
    if (!raw.projectResult || typeof raw.projectResult !== 'object' || Array.isArray(raw.projectResult)) return undefined;
    const source = raw.projectResult as Record<string, unknown>;
    if (source.kind === 'terminal') {
      if (typeof source.ok !== 'boolean'
        || !(source.exitCode === null || Number.isSafeInteger(source.exitCode))) return undefined;
      const failureDetails = Array.isArray(source.failureDetails)
        ? source.failureDetails.slice(0, 6).flatMap((detail) => {
          const safe = safeText(detail, 280);
          return safe ? [safe] : [];
        }) : undefined;
      const repairTargets = Array.isArray(source.repairTargets)
        ? source.repairTargets.slice(0, 4).flatMap((target) => {
          if (!target || typeof target !== 'object' || Array.isArray(target)) return [];
          const rawTarget = target as Record<string, unknown>;
          const path = safeRelativePath(rawTarget.path);
          return path && Number.isSafeInteger(rawTarget.line) && Number(rawTarget.line) > 0
            && Number.isSafeInteger(rawTarget.column) && Number(rawTarget.column) > 0
            ? [{ path, line: Number(rawTarget.line), column: Number(rawTarget.column) }] : [];
        }) : undefined;
      projectResult = {
        kind: 'terminal', ok: source.ok, exitCode: source.exitCode as number | null,
        ...(typeof source.errorCode === 'string' && /^[A-Z0-9_]{2,100}$/u.test(source.errorCode) ? { errorCode: source.errorCode } : {}),
        ...(typeof source.failureKind === 'string' && FAILURE_KINDS.has(source.failureKind as AgentProjectFailureKind)
          ? { failureKind: source.failureKind as AgentProjectFailureKind } : {}),
        ...(failureDetails?.length ? { failureDetails } : {}),
        ...(safeText(source.recoveryHint, 420) ? { recoveryHint: safeText(source.recoveryHint, 420) } : {}),
        ...(repairTargets?.length ? { repairTargets } : {}),
        ...(readObservation(source.observation) ? { observation: readObservation(source.observation) } : {}),
      };
    } else if (source.kind === 'filesystem'
      && typeof source.ok === 'boolean'
      && typeof source.operation === 'string' && OPERATIONS.has(source.operation)) {
      const path = safeRelativePath(source.path);
      const createdFiles = Array.isArray(source.createdFiles)
        ? source.createdFiles.slice(0, 80).flatMap((item) => {
          const safe = safeRelativePath(item);
          return safe ? [safe] : [];
        }) : undefined;
      projectResult = {
        kind: 'filesystem', ok: source.ok, operation: source.operation as 'list' | 'read' | 'search' | 'create' | 'create_tree' | 'edit',
        ...(path ? { path } : {}), ...(source.verified === true ? { verified: true } : {}),
        ...(createdFiles?.length ? { createdFiles } : {}),
      };
    } else if (source.kind === 'worktree' && source.ok === true) {
      const identity = readAgentProjectWorktreeIdentity(source);
      if (!identity) return undefined;
      projectResult = { kind: 'worktree', ok: true, ...identity };
    } else if (source.kind === 'worktree-apply' && typeof source.ok === 'boolean'
      && typeof source.applied === 'boolean' && typeof source.alreadyApplied === 'boolean'
      && Number.isSafeInteger(source.changedFiles) && Number(source.changedFiles) >= 0 && Number(source.changedFiles) <= 512
      && Number.isSafeInteger(source.added) && Number(source.added) >= 0
      && Number.isSafeInteger(source.modified) && Number(source.modified) >= 0
      && Number.isSafeInteger(source.deleted) && Number(source.deleted) >= 0
      && Number(source.added) + Number(source.modified) + Number(source.deleted) === Number(source.changedFiles)
      && !(source.applied && source.alreadyApplied)) {
      const identity = readAgentProjectWorktreeIdentity(source.identity);
      if (!identity) return undefined;
      projectResult = {
        kind: 'worktree-apply', ok: source.ok, applied: source.applied, alreadyApplied: source.alreadyApplied,
        changedFiles: Number(source.changedFiles), added: Number(source.added), modified: Number(source.modified),
        deleted: Number(source.deleted), identity,
      };
    } else return undefined;
  }

  return {
    sequence: Number(raw.sequence), callId: raw.callId, toolName: raw.toolName,
    inputDigest: raw.inputDigest, outputDigest: raw.outputDigest,
    ...(typeof raw.mutationDigest === 'string' ? { mutationDigest: raw.mutationDigest } : {}),
    outcome: raw.outcome as AgentAssistantToolRecoveryReceipt['outcome'],
    replay: raw.replay as AgentAssistantToolRecoveryReceipt['replay'],
    ...(projectResult ? { projectResult } : {}),
  };
}

export function readAgentAssistantToolRecoveryReceipts(value: unknown): AgentAssistantToolRecoveryReceipt[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > AGENT_ASSISTANT_RECOVERY_RECEIPT_LIMIT) return undefined;
  const receipts: AgentAssistantToolRecoveryReceipt[] = [];
  let previousSequence = 0;
  for (const raw of value) {
    const receipt = readAgentAssistantToolRecoveryReceipt(raw);
    if (!receipt || receipt.sequence <= previousSequence) return undefined;
    previousSequence = receipt.sequence;
    receipts.push(receipt);
  }
  return receipts;
}

export function appendAgentAssistantToolRecoveryReceipt(
  previous: unknown,
  next: AgentAssistantToolRecoveryReceipt,
): AgentAssistantToolRecoveryReceipt[] | undefined {
  const receipts = readAgentAssistantToolRecoveryReceipts(previous);
  if (!receipts) return undefined;
  const withoutDuplicate = receipts.filter((receipt) => receipt.callId !== next.callId);
  return [...withoutDuplicate, next].slice(-AGENT_ASSISTANT_RECOVERY_RECEIPT_LIMIT);
}

export function isAgentLocalRecoveryReceipt(receipt: AgentAssistantToolRecoveryReceipt) {
  if (receipt.replay === 'safe') return receipt.toolName === 'project_files_read';
  if (receipt.replay !== 'manual' || !receipt.projectResult) return false;
  const result = receipt.projectResult;
  if (result.kind === 'filesystem') {
    return MUTATIONS.has(result.operation) && (result.ok && result.verified === true
      || result.operation === 'create_tree' && !result.ok && Boolean(result.path && result.createdFiles?.length));
  }
  if (result.kind === 'terminal') {
    return (result.ok && result.exitCode === 0)
      || (!result.ok && result.exitCode !== null && result.exitCode !== 0
        && result.errorCode === AGENT_PROJECT_TERMINAL_EXIT_NONZERO);
  }
  if (result.kind === 'worktree') return result.ok;
  if (result.kind === 'worktree-apply') return result.ok;
  return false;
}

export function agentRecoveryHistoryCanContinue(
  receipts: readonly AgentAssistantToolRecoveryReceipt[],
  checkpoint: { phase?: unknown; outcome?: unknown; toolCallId?: unknown; toolName?: unknown; inputDigest?: unknown } | undefined,
  historySafe: boolean,
  mutationHistoryComplete: boolean,
) {
  if (!historySafe || !mutationHistoryComplete || !receipts.length || checkpoint?.phase !== 'after_tool') return false;
  const latest = receipts.at(-1)!;
  return latest.callId === checkpoint.toolCallId
    && latest.toolName === checkpoint.toolName
    && latest.inputDigest === checkpoint.inputDigest
    && latest.outcome === checkpoint.outcome
    && (latest.outcome === 'completed' || latest.outcome === 'failed')
    && receipts.every(isAgentLocalRecoveryReceipt);
}

export function agentRecoveryMutationFingerprint(receipt: AgentAssistantToolRecoveryReceipt): AgentAssistantProjectMutationFingerprint | undefined {
  const result = receipt.projectResult;
  const filesystemWrite = result?.kind === 'filesystem' && MUTATIONS.has(result.operation)
    && (result.ok || result.operation === 'create_tree' && Boolean(result.path && result.createdFiles?.length));
  const confirmedTerminal = result?.kind === 'terminal'
    && ((result.ok && result.exitCode === 0)
      || (!result.ok && result.exitCode !== null && result.exitCode !== 0 && result.errorCode === AGENT_PROJECT_TERMINAL_EXIT_NONZERO));
  if (!filesystemWrite && !confirmedTerminal) return undefined;
  return { toolName: receipt.toolName, inputDigest: receipt.mutationDigest || receipt.inputDigest };
}

export function agentRecoveryReadbackTarget(receipt: AgentAssistantToolRecoveryReceipt): AgentAssistantProjectReadbackTarget | undefined {
  const result = receipt.projectResult;
  const filesystemWrite = result?.kind === 'filesystem' && MUTATIONS.has(result.operation)
    && (result.ok && result.verified === true
      || result.operation === 'create_tree' && !result.ok && Boolean(result.path && result.createdFiles?.length));
  const confirmedTerminal = result?.kind === 'terminal'
    && ((result.ok && result.exitCode === 0)
      || (!result.ok && result.exitCode !== null && result.exitCode !== 0 && result.errorCode === AGENT_PROJECT_TERMINAL_EXIT_NONZERO));
  if (filesystemWrite && result?.kind === 'filesystem' && result.path) {
    return { kind: 'filesystem', path: result.path, operation: result.operation === 'create_tree' ? 'list' : 'read', sequence: receipt.sequence };
  }
  if (confirmedTerminal) return { kind: 'terminal', path: '.', operation: 'list', sequence: receipt.sequence };
  return undefined;
}

export function readAgentAssistantProjectReadbackTarget(value: unknown): AgentAssistantProjectReadbackTarget | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if ((raw.kind !== 'terminal' && raw.kind !== 'filesystem')
    || (raw.operation !== 'read' && raw.operation !== 'list')
    || !Number.isSafeInteger(raw.sequence) || Number(raw.sequence) < 1) return undefined;
  const path = raw.kind === 'terminal' && raw.path === '.' ? '.' : safeRelativePath(raw.path);
  if (!path || raw.kind === 'terminal' && (path !== '.' || raw.operation !== 'list')) return undefined;
  return { kind: raw.kind, path, operation: raw.operation, sequence: Number(raw.sequence) };
}

export function agentRecoveryReadbackMatches(target: AgentAssistantProjectReadbackTarget, receipt: AgentAssistantToolRecoveryReceipt) {
  const result = receipt.projectResult;
  if (receipt.sequence <= target.sequence || receipt.replay !== 'safe' || receipt.outcome !== 'completed'
    || result?.kind !== 'filesystem' || !result.ok || !result.path || result.operation !== target.operation) return false;
  return target.path === result.path;
}

export function agentRecoveryToolBlockReason(input: {
  toolName: string;
  inputDigest: string;
  projectFilesReadToolName: string;
  readbackRequired: boolean;
  readbackConfirmed: boolean;
  readbackTarget?: AgentAssistantProjectReadbackTarget;
  readbackPath?: string;
  readbackOperation?: string;
  mutationFingerprints: readonly AgentAssistantProjectMutationFingerprint[];
}) {
  if (input.readbackRequired && !input.readbackConfirmed && input.toolName !== input.projectFilesReadToolName) {
    const target = input.readbackTarget;
    const instruction = target ? `请先对项目路径 ${target.path} 执行 ${target.operation} 读取` : '请先读取当前已授权项目';
    return `恢复检查点要求核验中断前的项目状态；${instruction}并取得真实回执前，不能执行写入、命令或外部操作。`;
  }
  if (input.readbackRequired && !input.readbackConfirmed && input.toolName === input.projectFilesReadToolName && input.readbackTarget) {
    const path = (input.readbackPath || '.').replaceAll(String.fromCharCode(92), '/');
    if (path !== input.readbackTarget.path || input.readbackOperation !== input.readbackTarget.operation) {
      return `恢复读回必须准确匹配路径 ${input.readbackTarget.path} 和操作 ${input.readbackTarget.operation}；请按该目标重新发起只读检查。`;
    }
  }
  if (input.readbackRequired && input.readbackConfirmed && input.toolName === input.projectFilesReadToolName) {
    return '当前恢复检查已完成；请依据保存的结果继续原任务，不要重复读取同一项目来重建历史。';
  }
  if (input.mutationFingerprints.some((item) => item.toolName === input.toolName && item.inputDigest === input.inputDigest)) {
    return '这个项目操作已在中断前执行过；请依据保存的回执和当前文件状态继续，不要重复执行相同写入或命令。';
  }
}

export function appendAgentAssistantProjectMutationFingerprint(
  previous: readonly AgentAssistantProjectMutationFingerprint[],
  next: AgentAssistantProjectMutationFingerprint,
) {
  const unique = previous.filter((item) => item.toolName !== next.toolName || item.inputDigest !== next.inputDigest);
  return [...unique, next].slice(-AGENT_ASSISTANT_PROJECT_MUTATION_FINGERPRINT_LIMIT);
}
