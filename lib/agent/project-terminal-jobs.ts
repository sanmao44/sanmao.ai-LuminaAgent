import { createHash, randomUUID } from 'node:crypto';
import type {
  AgentProjectTerminalJobSnapshot,
  AgentProjectTerminalJobState,
  AgentProjectTerminalJobsPort,
  AgentProjectTerminalJobOutputChannel,
  AgentProjectTerminalResult,
  AgentProjectTerminalPort,
  AgentProjectTerminalSupervisorSnapshot,
  AgentProjectTerminalSupervisorToolchainSetup,
} from '@/packages/contracts/project-terminal';
import { isValidAgentProjectTerminalCommand } from '@/packages/contracts/project-terminal';
import { acknowledgeProjectTerminalSupervisorJob, cancelProjectTerminalSupervisorJob, readProjectTerminalSupervisorSnapshot } from './project-terminal-supervisor-client';
import type { AgentCommandStep } from '@/packages/contracts/local-command';
import type { TaskRecord, TaskRepository } from '@/packages/contracts/storage';
import { AGENT_COMMAND_MAX_TIMEOUT_MS } from '@/packages/contracts/local-command';
import { createTaskRepository } from '@/lib/repositories/task-repository';
import { TaskRuntime } from '@/packages/task-runtime/runtime';
import { commandOutputPreview } from './command-step-preview';
import { ProjectTerminalOutputRing, type ProjectTerminalOutputRingSnapshot } from './project-terminal-output-ring';

const MAX_ACTIVE_JOBS = 24;
const MAX_ACTIVE_JOBS_PER_OWNER = 4;
const MAX_RETAINED_JOBS = 128;
const COMPLETED_JOB_TTL_MS = 60 * 60_000;
const MAX_WAIT_MS = 30_000;
const CANCEL_CONFIRM_MS = 8_000;
const MAX_JOB_OUTPUT_BYTES = 32 * 1024;
const MAX_JOB_OUTPUT_LINE_CHARS = 8 * 1024;
const OUTPUT_PUBLISH_INTERVAL_MS = 120;
const JOB_CHECKPOINT_INTERVAL_MS = 1_000;
const RESTARTED_JOB_ERROR = '服务重启后未找到可接管的沙箱进程；命令没有重放，请核对项目状态后继续。';
const JOB_STATES = new Set<AgentProjectTerminalJobState>([
  'starting', 'running', 'cancelling', 'succeeded', 'failed', 'timed_out', 'cancelled', 'unknown',
]);

type StoredProjectTerminalJob = TaskRecord & {
  ownerHash: string;
  command: string;
  directory: string;
  state: AgentProjectTerminalJobState;
  version: number;
  updatedAt: string;
  detached?: boolean;
  supervisorJobId?: string;
  toolchainPhase?: 'setup' | 'prepared' | 'command' | 'finished';
  toolchainSetup?: AgentProjectTerminalSupervisorToolchainSetup;
  toolchainRootDirectory?: string;
  output: ProjectTerminalOutputRingSnapshot;
  step?: AgentCommandStep;
  result?: AgentProjectTerminalResult;
  error?: string;
};

type OutputStreamState = { pending: string; discardUntilNewline: boolean };
type OutputStreams = Record<AgentProjectTerminalJobOutputChannel, OutputStreamState>;

type LiveProjectJob = AgentProjectTerminalJobSnapshot & {
  ownerHash: string;
  controller: AbortController;
  stopSignal?: AbortSignal;
  onRunStop?: () => void;
  waiters: Set<() => void>;
  output: ProjectTerminalOutputRing;
  outputStreams: OutputStreams;
  outputPublishTimer?: ReturnType<typeof setTimeout>;
  persistTimer?: ReturnType<typeof setTimeout>;
  persistChain: Promise<void>;
  supervisorJobId?: string;
  toolchainPhase?: 'setup' | 'prepared' | 'command' | 'finished';
  toolchainSetup?: AgentProjectTerminalSupervisorToolchainSetup;
  toolchainRootDirectory?: string;
  resumePromise?: Promise<void>;
  supervisorVersion?: number;
  supervisorAttached?: boolean;
  supervisorSync?: Promise<boolean>;
};

function taskState(state: AgentProjectTerminalJobState) {
  if (state === 'starting') return 'running' as const;
  if (state === 'running') return 'running' as const;
  if (state === 'cancelling') return 'waiting' as const;
  if (state === 'succeeded') return 'succeeded' as const;
  if (state === 'cancelled') return 'cancelled' as const;
  return 'failed' as const;
}

const taskRuntime = new TaskRuntime<AgentProjectTerminalJobState>(taskState);

function isTerminal(state: AgentProjectTerminalJobState) {
  return !taskRuntime.isActive(state);
}

function transition(record: LiveProjectJob, next: AgentProjectTerminalJobState) {
  const currentTaskState = taskRuntime.state(record.state);
  const nextTaskState = taskRuntime.state(next);
  if (currentTaskState !== nextTaskState && !taskRuntime.canTransition(currentTaskState, nextTaskState)) {
    throw new Error(`无效的终端任务状态转换：${record.state} -> ${next}`);
  }
  record.state = next;
}

function stateFromResult(result: AgentProjectTerminalResult): AgentProjectTerminalJobState {
  if (result.cancelled) return 'cancelled';
  if (result.timedOut) return 'timed_out';
  if (result.exitCode === null) return 'unknown';
  return result.exitCode === 0 && !result.error ? 'succeeded' : 'failed';
}

function setState(record: LiveProjectJob, next: AgentProjectTerminalJobState) {
  if (record.state === next) return;
  transition(record, next);
}

function snapshot(record: LiveProjectJob): AgentProjectTerminalJobSnapshot {
  return {
    id: record.id,
    command: record.command,
    directory: record.directory,
    state: record.state,
    version: record.version,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    durable: record.durable,
    ...(record.detached ? { detached: true } : {}),
    ...(record.step ? { step: { ...record.step, args: [...record.step.args] } } : {}),
    ...(record.result ? { result: { ...record.result } } : {}),
    ...(record.error ? { error: record.error } : {}),
  };
}

function scheduleOutputPublish(record: LiveProjectJob, publish: (record: LiveProjectJob) => void) {
  if (record.outputPublishTimer) return;
  record.outputPublishTimer = setTimeout(() => {
    record.outputPublishTimer = undefined;
    publish(record);
  }, OUTPUT_PUBLISH_INTERVAL_MS);
}

function appendVisibleOutput(
  record: LiveProjectJob,
  channel: AgentProjectTerminalJobOutputChannel,
  text: string,
  publish: (record: LiveProjectJob) => void,
  gapBefore = false,
) {
  const changed = record.output.append(text, { channel, ...(gapBefore ? { gapBefore: true as const } : {}) }, MAX_JOB_OUTPUT_BYTES);
  if (changed) scheduleOutputPublish(record, publish);
}

function isRecognizedServiceReadinessLine(line: string) {
  const text = line.replace(/\u001b\[[0-?]*[ -/]*[@-~]/gu, '').trim();
  if (/^✓\s*Ready in \d+(?:\.\d+)?\s*(?:ms|s)$/iu.test(text)
    || /^VITE v\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)? ready in \d+(?:\.\d+)?\s*(?:ms|s)$/iu.test(text)) return true;
  const portLine = /^(?:Server|Application|Dev server) is ready and listening on port (\d{1,5})$/iu.exec(text);
  if (!portLine) return false;
  const port = Number(portLine[1]);
  return port >= 1 && port <= 65_535;
}

function captureOutput(
  record: LiveProjectJob,
  channel: AgentProjectTerminalJobOutputChannel,
  text: string,
  publish: (record: LiveProjectJob) => void,
) {
  if (!text) return;
  const stream = record.outputStreams[channel];
  let visibleOutput = '';
  let hasGap = false;
  if (stream.discardUntilNewline) {
    const newline = text.indexOf('\n');
    if (newline < 0) return;
    text = text.slice(newline + 1);
    stream.discardUntilNewline = false;
  }
  let pending = stream.pending + text;
  stream.pending = '';
  while (pending) {
    const newline = pending.indexOf('\n');
    if (newline < 0) {
      if (pending.length > MAX_JOB_OUTPUT_LINE_CHARS) {
        visibleOutput += '[超长输出行已隐藏]\n';
        hasGap = true;
        stream.discardUntilNewline = true;
      } else {
        stream.pending = pending;
      }
      break;
    }
    const line = pending.slice(0, newline + 1);
    pending = pending.slice(newline + 1);
    if (line.length > MAX_JOB_OUTPUT_LINE_CHARS) {
      visibleOutput += '[超长输出行已隐藏]\n';
      hasGap = true;
      continue;
    }
    const preview = commandOutputPreview({
      stdout: channel === 'stdout' ? line : '',
      stderr: channel === 'stderr' ? line : '',
      outputTruncated: false,
    }, true);
    const visible = (channel === 'stdout' ? preview.stdout : preview.stderr).trim();
    if (isRecognizedServiceReadinessLine(line)) visibleOutput += '[服务就绪日志已核对]\n';
    else if (visible) visibleOutput += `${visible}\n`;
    hasGap ||= preview.outputTruncated;
  }
  appendVisibleOutput(record, channel, visibleOutput, publish, hasGap);
}

function flushOutput(record: LiveProjectJob, publish: (record: LiveProjectJob) => void) {
  for (const channel of ['stdout', 'stderr'] as const) {
    const stream = record.outputStreams[channel];
    if (!stream.discardUntilNewline && stream.pending) {
      const line = stream.pending;
      stream.pending = '';
      const preview = commandOutputPreview({
        stdout: channel === 'stdout' ? line : '',
        stderr: channel === 'stderr' ? line : '',
        outputTruncated: false,
      }, true);
      const visible = (channel === 'stdout' ? preview.stdout : preview.stderr).trim();
      if (visible) appendVisibleOutput(record, channel, visible, publish, preview.outputTruncated);
    }
  }
  if (record.outputPublishTimer) {
    clearTimeout(record.outputPublishTimer);
    record.outputPublishTimer = undefined;
    publish(record);
  }
}

function ownerDigest(owner: string) {
  return createHash('sha256').update(owner).digest('hex');
}

function sanitizedResult(result: AgentProjectTerminalResult): AgentProjectTerminalResult {
  const stdout = commandOutputPreview({ stdout: result.stdout, stderr: '', outputTruncated: result.outputTruncated }, true);
  const stderr = commandOutputPreview({ stdout: '', stderr: result.stderr, outputTruncated: result.outputTruncated }, true);
  const error = result.error
    ? commandOutputPreview({ stdout: result.error, stderr: '', outputTruncated: false }, true).stdout || '[错误详情已隐藏]'
    : undefined;
  return {
    ...result,
    stdout: stdout.stdout,
    stderr: stderr.stderr,
    outputTruncated: result.outputTruncated || stdout.outputTruncated || stderr.outputTruncated,
    ...(error ? { error } : {}),
  };
}

function storedJob(record: LiveProjectJob): StoredProjectTerminalJob {
  return {
    id: record.id,
    idempotencyKey: `project-terminal-job:${record.id}`,
    createdAt: new Date(record.createdAt).toISOString(),
    ownerHash: record.ownerHash,
    command: record.command,
    directory: record.directory,
    state: record.state,
    version: record.version,
    updatedAt: new Date(record.updatedAt).toISOString(),
    ...(record.detached ? { detached: true } : {}),
    ...(record.supervisorJobId ? { supervisorJobId: record.supervisorJobId } : {}),
    ...(record.toolchainPhase ? { toolchainPhase: record.toolchainPhase } : {}),
    ...(record.toolchainSetup ? { toolchainSetup: record.toolchainSetup } : {}),
    ...(record.toolchainRootDirectory ? { toolchainRootDirectory: record.toolchainRootDirectory } : {}),
    output: record.output.snapshot(),
    ...(record.result ? { result: sanitizedResult(record.result) } : {}),
    ...(record.error ? {
      error: commandOutputPreview({ stdout: record.error, stderr: '', outputTruncated: false }, true).stdout || '[错误详情已隐藏]',
    } : {}),
  };
}

function isStoredToolchainSetup(value: unknown): value is AgentProjectTerminalSupervisorToolchainSetup {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const setup = value as Partial<AgentProjectTerminalSupervisorToolchainSetup>;
  if (setup.kind === 'python') return setup.requestedMinor === undefined
    || (typeof setup.requestedMinor === 'string' && /^\d{1,2}$/u.test(setup.requestedMinor));
  if (setup.kind === 'go') return true;
  if (setup.kind === 'dotnet') return setup.sdkVersion === undefined
    || (typeof setup.sdkVersion === 'string' && /^\d{1,3}\.\d{1,3}\.\d{1,4}$/u.test(setup.sdkVersion));
  if (setup.kind !== 'rust' || typeof setup.channel !== 'string'
    || !/^(?:stable|beta|nightly|\d{1,3}\.\d{1,3}(?:\.\d{1,3})?|(?:stable|beta|nightly)-\d{4}-\d{2}-\d{2})$/u.test(setup.channel)
    || !Array.isArray(setup.components) || !Array.isArray(setup.targets)) return false;
  const validItems = (items: unknown[]) => items.length <= 32 && items.every((item) =>
    typeof item === 'string' && item.length <= 64 && /^[A-Za-z0-9._-]+$/u.test(item));
  return validItems(setup.components) && validItems(setup.targets);
}

function isStoredProjectTerminalJob(value: unknown): value is StoredProjectTerminalJob {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Partial<StoredProjectTerminalJob>;
  return typeof record.id === 'string' && record.id.length > 0 && record.id.length <= 64
    && typeof record.createdAt === 'string' && Number.isFinite(Date.parse(record.createdAt))
    && typeof record.ownerHash === 'string' && /^[a-f0-9]{64}$/u.test(record.ownerHash)
    && isValidAgentProjectTerminalCommand(record.command)
    && typeof record.directory === 'string' && record.directory.length > 0 && record.directory.length <= 32_768
    && typeof record.state === 'string' && JOB_STATES.has(record.state as AgentProjectTerminalJobState)
    && (record.detached === undefined || typeof record.detached === 'boolean')
    && (record.supervisorJobId === undefined || (typeof record.supervisorJobId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(record.supervisorJobId)))
    && (record.toolchainPhase === undefined || ['setup', 'prepared', 'command', 'finished'].includes(record.toolchainPhase))
    && (record.toolchainSetup === undefined || isStoredToolchainSetup(record.toolchainSetup))
    && (record.toolchainRootDirectory === undefined || (typeof record.toolchainRootDirectory === 'string'
      && record.toolchainRootDirectory.length > 0 && record.toolchainRootDirectory.length <= 32_768))
    && (record.toolchainPhase !== 'setup' || Boolean(record.toolchainSetup && record.supervisorJobId))
    && (record.toolchainPhase !== 'prepared' || Boolean(record.toolchainSetup && record.toolchainRootDirectory))
    && Number.isSafeInteger(record.version) && (record.version as number) >= 0
    && typeof record.updatedAt === 'string' && Number.isFinite(Date.parse(record.updatedAt));
}

function restoredResult(value: unknown): AgentProjectTerminalResult | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const result = value as Partial<AgentProjectTerminalResult>;
  if (typeof result.command !== 'string' || typeof result.directory !== 'string'
    || (result.exitCode !== null && !Number.isSafeInteger(result.exitCode))
    || typeof result.stdout !== 'string' || typeof result.stderr !== 'string'
    || !Number.isFinite(result.durationMs) || typeof result.timedOut !== 'boolean'
    || typeof result.cancelled !== 'boolean' || typeof result.outputTruncated !== 'boolean') return undefined;
  return sanitizedResult(result as AgentProjectTerminalResult);
}

function supervisorStepState(state: AgentProjectTerminalSupervisorSnapshot['state']): AgentCommandStep['state'] {
  if (state === 'starting' || state === 'running') return 'running';
  return state;
}

function isConfirmedSupervisorTerminal(state: AgentProjectTerminalSupervisorSnapshot['state']) {
  return state === 'succeeded' || state === 'failed' || state === 'timed_out' || state === 'cancelled';
}

function restoreSupervisorSnapshot(record: LiveProjectJob, value: AgentProjectTerminalSupervisorSnapshot) {
  record.output = new ProjectTerminalOutputRing();
  record.outputStreams = {
    stdout: { pending: '', discardUntilNewline: false },
    stderr: { pending: '', discardUntilNewline: false },
  };
  const noPublish = () => undefined;
  if (value.output.lossy) {
    appendVisibleOutput(record, 'stdout', '[监督进程较早输出已裁剪]\n', noPublish, true);
  }
  for (const chunk of value.output.chunks) {
    captureOutput(record, chunk.channel || 'stdout', chunk.text, noPublish);
  }
  const rawOutput = value.output.chunks.map((chunk) => chunk.text).join('');
  if (value.error && !rawOutput.includes(value.error)) captureOutput(record, 'stderr', value.error + String.fromCharCode(10), noPublish);
  flushOutput(record, noPublish);

  record.state = value.state;
  record.supervisorVersion = value.version;
  record.supervisorAttached = value.state === 'starting' || value.state === 'running';
  record.updatedAt = value.updatedAt || record.updatedAt;
  record.version = Math.max(record.version + 1, value.version);
  record.error = value.error
    ? commandOutputPreview({ stdout: value.error, stderr: '', outputTruncated: false }, true).stdout || '[终端错误详情已隐藏]'
    : undefined;

  const chunks = record.output.snapshot().chunks;
  const stdout = chunks.filter((chunk) => chunk.channel !== 'stderr').map((chunk) => chunk.text).join('');
  const stderr = chunks.filter((chunk) => chunk.channel === 'stderr').map((chunk) => chunk.text).join('');
  const outputTruncated = value.output.lossy || chunks.some((chunk) => chunk.gapBefore === true);
  const stepState = supervisorStepState(value.state);
  record.step = {
    id: value.id,
    label: '沙箱终端命令',
    executable: '操作系统沙箱',
    args: [],
    directory: record.directory,
    state: stepState,
    exitCode: value.result?.exitCode ?? null,
    durationMs: value.result?.durationMs ?? 0,
    stdout,
    stderr,
    outputTruncated,
    ...(record.error ? { error: record.error } : {}),
  };
  record.result = value.result
    ? sanitizedResult({
      command: record.command,
      directory: record.directory,
      exitCode: value.result.exitCode,
      stdout,
      stderr,
      durationMs: value.result.durationMs,
      timedOut: value.result.timedOut,
      cancelled: value.result.cancelled,
      outputTruncated,
      ...(record.error ? { error: record.error } : {}),
    })
    : undefined;
}
function restoreToolchainSetupSnapshot(record: LiveProjectJob, value: AgentProjectTerminalSupervisorSnapshot) {
  record.supervisorVersion = value.version;
  record.updatedAt = value.updatedAt || record.updatedAt;
  record.version = Math.max(record.version + 1, value.version);
  record.error = value.error
    ? commandOutputPreview({ stdout: value.error, stderr: '', outputTruncated: false }, true).stdout || '[工具链准备错误已隐藏]'
    : undefined;
  const args: string[] = [];
  for (const chunk of value.output.chunks) {
    for (const line of chunk.text.split(/\r?\n/u)) {
      if (!line) continue;
      try {
        const event = JSON.parse(line) as Record<string, unknown>;
        if (event.event !== 'toolchain_progress' || typeof event.stage !== 'string' || typeof event.version !== 'string') continue;
        const size = Number.isSafeInteger(event.downloadedBytes) && Number.isSafeInteger(event.totalBytes)
          ? ' (' + event.downloadedBytes + '/' + event.totalBytes + ' bytes)' : '';
        args.push(event.stage + ' ' + event.version + size);
      } catch { /* Supervisor progress is bounded and non-authoritative. */ }
    }
  }
  const succeeded = value.state === 'succeeded'
    && typeof value.result?.toolchainRootDirectory === 'string'
    && value.result.toolchainRootDirectory.length > 0
    && value.result.toolchainRootDirectory.length <= 32_768;
  const pending = value.state === 'starting' || value.state === 'running';
  record.supervisorAttached = pending;
  if (succeeded) {
    record.toolchainPhase = 'prepared';
    record.toolchainRootDirectory = value.result?.toolchainRootDirectory;
    record.state = 'running';
    record.error = undefined;
    record.result = undefined;
    if (args.length === 0) args.push('工具链已就绪，等待恢复原命令');
  } else if (pending) {
    record.state = 'running';
    if (args.length === 0) args.push('正在独立准备工具链');
    record.result = undefined;
  } else {
    record.toolchainPhase = 'finished';
    record.state = value.state === 'starting' || value.state === 'running' || value.state === 'succeeded' ? 'unknown' : value.state;
    if (value.state === 'succeeded') record.error = '工具链监督进程未返回可验证的安装目录；原命令没有重放。';
    record.result = sanitizedResult({
      command: record.command,
      directory: record.directory,
      exitCode: value.state === 'succeeded' ? null : value.result?.exitCode ?? (value.state === 'cancelled' ? null : 1),
      stdout: '',
      stderr: '',
      durationMs: value.result?.durationMs ?? 0,
      timedOut: value.result?.timedOut === true,
      cancelled: value.result?.cancelled === true,
      outputTruncated: value.output.lossy,
      ...(record.error ? { error: record.error } : {}),
    });
  }
  record.step = {
    id: value.id,
    label: '自动准备 ' + (record.toolchainSetup?.kind || '项目') + ' 工具链',
    executable: 'SANMAO Runtime Manager',
    args: args.slice(-32),
    directory: record.directory,
    state: pending ? 'running' : succeeded ? 'succeeded' : value.state === 'starting' || value.state === 'succeeded' ? 'unknown' : value.state,
    exitCode: succeeded ? 0 : value.result?.exitCode ?? null,
    durationMs: value.result?.durationMs ?? 0,
    stdout: '',
    stderr: '',
    outputTruncated: value.output.lossy,
    ...(record.error ? { error: record.error } : {}),
  };
}

export function createProjectTerminalJobsPort(dependencies: {
  repository?: TaskRepository<StoredProjectTerminalJob>;
  now?: () => number;
  readSupervisorSnapshot?: typeof readProjectTerminalSupervisorSnapshot;
  acknowledgeSupervisorJob?: typeof acknowledgeProjectTerminalSupervisorJob;
  cancelSupervisorJob?: typeof cancelProjectTerminalSupervisorJob;
} = {}): AgentProjectTerminalJobsPort {
  const repository = dependencies.repository || createTaskRepository<StoredProjectTerminalJob>({
    fileName: 'agent-project-terminal-jobs.json',
    fileMode: 0o600,
    maxList: MAX_RETAINED_JOBS,
  });
  const now = dependencies.now || Date.now;
  const readSupervisorSnapshot = dependencies.readSupervisorSnapshot || readProjectTerminalSupervisorSnapshot;
  const acknowledgeSupervisorJob = dependencies.acknowledgeSupervisorJob || acknowledgeProjectTerminalSupervisorJob;
  const cancelSupervisorJob = dependencies.cancelSupervisorJob || cancelProjectTerminalSupervisorJob;
  const jobs = new Map<string, LiveProjectJob>();
  const startingJobs = new Map<string, Promise<AgentProjectTerminalJobSnapshot>>();
  let readyPromise: Promise<void> | undefined;

  function ensureReady() {
    if (!readyPromise) {
      readyPromise = (async () => {
        const rows = await repository.list(MAX_RETAINED_JOBS);
        for (const row of rows) {
          if (!isStoredProjectTerminalJob(row)) continue;
          const output = ProjectTerminalOutputRing.restore(row.output, MAX_JOB_OUTPUT_BYTES);
          const createdAt = Date.parse(row.createdAt);
          const updatedAt = Date.parse(row.updatedAt);
          const wasActive = taskRuntime.isActive(row.state);
          const record: LiveProjectJob = {
            id: row.id,
            ownerHash: row.ownerHash,
            command: row.command,
            directory: row.directory,
            state: row.state,
            version: row.version,
            createdAt,
            updatedAt,
            durable: true,
            ...(row.detached ? { detached: true } : {}),
            ...(row.supervisorJobId ? { supervisorJobId: row.supervisorJobId } : {}),
            ...(row.toolchainPhase ? { toolchainPhase: row.toolchainPhase } : {}),
            ...(row.toolchainSetup ? { toolchainSetup: row.toolchainSetup } : {}),
            ...(row.toolchainRootDirectory ? { toolchainRootDirectory: row.toolchainRootDirectory } : {}),
            controller: new AbortController(),
            waiters: new Set(),
            output: output || new ProjectTerminalOutputRing(),
            outputStreams: {
              stdout: { pending: '', discardUntilNewline: false },
              stderr: { pending: '', discardUntilNewline: false },
            },
            persistChain: Promise.resolve(),
            ...(row.step && typeof row.step === 'object' ? { step: { ...row.step, args: [...row.step.args] } } : {}),
            ...(restoredResult(row.result) ? { result: restoredResult(row.result) } : {}),
            ...(typeof row.error === 'string' ? { error: row.error.slice(0, 2_000) } : {}),
          };
          jobs.set(record.id, record);

          if (record.supervisorJobId) {
            let supervisorSnapshot: AgentProjectTerminalSupervisorSnapshot | null = null;
            try {
              supervisorSnapshot = await readSupervisorSnapshot({ id: record.supervisorJobId });
            } catch { /* Reconciliation can retry from the task read path; never replay the command. */ }
            if (supervisorSnapshot) {
              if (record.toolchainPhase === 'setup') restoreToolchainSetupSnapshot(record, supervisorSnapshot);
              else {
                restoreSupervisorSnapshot(record, supervisorSnapshot);
                record.supervisorAttached ||= wasActive;
              }
              await persistNow(record);
              if (isConfirmedSupervisorTerminal(supervisorSnapshot.state) && record.durable) {
                const acknowledged = await acknowledgeSupervisorJob({ id: record.supervisorJobId }).catch(() => false);
                if (acknowledged) record.supervisorAttached = false;
              }
              continue;
            }
          }

          if (wasActive) {
            record.state = 'unknown';
            record.version += 1;
            record.updatedAt = now();
            record.error = !output && !record.supervisorJobId
              ? '持久化日志无法读取；任务状态不能确认。'
              : RESTARTED_JOB_ERROR;
            record.supervisorAttached = Boolean(record.supervisorJobId);
            await persistNow(record);
          } else if (!output && record.state === 'unknown') {
            record.error = '持久化日志无法读取；任务状态不能确认。';
            await persistNow(record);
          } else if (record.supervisorJobId) {
            try {
              await acknowledgeSupervisorJob({ id: record.supervisorJobId });
            } catch { /* A terminal task record remains authoritative if cleanup is unavailable. */ }
          }
        }
      })().catch((error: unknown) => {
        readyPromise = undefined;
        throw error;
      });
    }
    return readyPromise;
  }

  async function persistNow(record: LiveProjectJob) {
    if (record.persistTimer) {
      clearTimeout(record.persistTimer);
      record.persistTimer = undefined;
    }
    const value = storedJob(record);
    const operation = record.persistChain.then(async () => {
      const saved = await repository.update(record.id, value);
      if (!saved) throw new Error('终端任务持久化记录已不存在。');
    });
    record.persistChain = operation.then(() => {
      record.durable = true;
    }, () => {
      record.durable = false;
    });
    await record.persistChain;
  }

  function schedulePersist(record: LiveProjectJob) {
    if (record.persistTimer) return;
    record.persistTimer = setTimeout(() => {
      record.persistTimer = undefined;
      void persistNow(record);
    }, JOB_CHECKPOINT_INTERVAL_MS);
  }

  function publish(record: LiveProjectJob) {
    record.version += 1;
    record.updatedAt = now();
    for (const resolve of record.waiters) resolve();
    record.waiters.clear();
    schedulePersist(record);
  }

  async function prune() {
    const cutoff = now() - COMPLETED_JOB_TTL_MS;
    for (const [id, record] of jobs) {
      if (isTerminal(record.state) && record.updatedAt < cutoff) {
        jobs.delete(id);
        if (record.persistTimer) clearTimeout(record.persistTimer);
        if (record.outputPublishTimer) clearTimeout(record.outputPublishTimer);
        await record.persistChain;
        await repository.remove(id);
      }
    }
    if (jobs.size <= MAX_RETAINED_JOBS) return;
    const completed = [...jobs.values()]
      .filter((record) => isTerminal(record.state))
      .sort((left, right) => left.updatedAt - right.updatedAt);
    while (jobs.size > MAX_RETAINED_JOBS && completed.length) {
      const expired = completed.shift();
      if (expired) {
        jobs.delete(expired.id);
        if (expired.persistTimer) clearTimeout(expired.persistTimer);
        if (expired.outputPublishTimer) clearTimeout(expired.outputPublishTimer);
        await expired.persistChain;
        await repository.remove(expired.id);
      }
    }
  }

  function owned(owner: string, jobId: string, directory: string) {
    const record = jobs.get(jobId);
    return record?.ownerHash === ownerDigest(owner) && record.directory === directory ? record : undefined;
  }

  async function syncSupervisor(record: LiveProjectJob) {
    if (!record.supervisorAttached || !record.supervisorJobId) return false;
    const supervisorJobId = record.supervisorJobId;
    if (record.supervisorSync) return await record.supervisorSync;
    const sync = (async () => {
      let value: AgentProjectTerminalSupervisorSnapshot | null = null;
      try {
        value = await readSupervisorSnapshot({ id: supervisorJobId });
      } catch { return false; }
      if (!value) return false;
      const previousVersion = record.supervisorVersion ?? -1;
      const changed = value.version > previousVersion;
      if (changed) {
        if (record.toolchainPhase === 'setup') restoreToolchainSetupSnapshot(record, value);
        else restoreSupervisorSnapshot(record, value);
        publish(record);
        await persistNow(record);
      }
      if (isConfirmedSupervisorTerminal(value.state) && record.durable) {
        const acknowledged = await acknowledgeSupervisorJob({ id: supervisorJobId }).catch(() => false);
        if (acknowledged) record.supervisorAttached = false;
      }
      return changed;
    })();
    record.supervisorSync = sync;
    try {
      return await sync;
    } finally {
      if (record.supervisorSync === sync) record.supervisorSync = undefined;
    }
  }

  async function waitForJobChange(record: LiveProjectJob, afterVersion: number, timeoutMs: number, signal?: AbortSignal) {
    if (!record.supervisorAttached) return await waitForChange(record, afterVersion, timeoutMs, signal);
    const deadline = Date.now() + Math.max(0, Math.min(timeoutMs, MAX_WAIT_MS));
    while (record.version <= afterVersion && record.supervisorAttached && !signal?.aborted) {
      await syncSupervisor(record);
      if (record.version > afterVersion || !record.supervisorAttached || Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(500, deadline - Date.now())));
    }
  }
  async function waitForChange(
    record: LiveProjectJob,
    afterVersion: number,
    timeoutMs: number,
    signal?: AbortSignal,
  ) {
    if (record.version > afterVersion || isTerminal(record.state) || signal?.aborted) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', finish);
        record.waiters.delete(finish);
        resolve();
      };
      const timer = setTimeout(finish, Math.max(0, Math.min(timeoutMs, MAX_WAIT_MS)));
      record.waiters.add(finish);
      signal?.addEventListener('abort', finish, { once: true });
      if (record.version > afterVersion || isTerminal(record.state) || signal?.aborted) finish();
    });
  }

  function launchTerminalRun(record: LiveProjectJob, input: {
    terminal: AgentProjectTerminalPort;
    readOnly?: boolean;
    stopSignal?: AbortSignal;
    onStep?: (step: AgentCommandStep) => void;
    preparedToolchain?: {
      kind: AgentProjectTerminalSupervisorToolchainSetup['kind'];
      rootDirectory: string;
      supervisorJobId?: string;
    };
  }) {
    const onRunStop = () => {
      const reason = input.stopSignal?.reason;
      if (reason && typeof reason === 'object' && 'message' in reason && reason.message === 'AGENT_CANCELLED') {
        setState(record, 'cancelling');
        record.controller.abort(new Error('AGENT_PROJECT_TERMINAL_JOB_CANCELLED'));
        publish(record);
      }
    };
    record.stopSignal = input.stopSignal;
    record.onRunStop = onRunStop;
    if (input.stopSignal?.aborted) onRunStop();
    else input.stopSignal?.addEventListener('abort', onRunStop, { once: true });

    const persistSupervisorReference = async (supervisorJobId: string, phase: 'setup' | 'command', setup?: AgentProjectTerminalSupervisorToolchainSetup, prepared?: {
      kind: AgentProjectTerminalSupervisorToolchainSetup['kind'];
      rootDirectory: string;
    }) => {
      const previousSupervisorJobId = record.supervisorJobId;
      record.supervisorJobId = supervisorJobId;
      record.supervisorVersion = undefined;
      record.supervisorAttached = false;
      record.toolchainPhase = phase;
      if (setup) {
        record.toolchainSetup = setup;
        record.toolchainRootDirectory = undefined;
      }
      if (prepared) record.toolchainRootDirectory = prepared.rootDirectory;
      publish(record);
      await persistNow(record);
      if (!record.durable) throw new Error('终端任务状态未能可靠保存，监督进程没有启动。');
      if (previousSupervisorJobId && previousSupervisorJobId !== supervisorJobId) {
        await acknowledgeSupervisorJob({ id: previousSupervisorJobId }).catch(() => false);
      }
    };

    const run = async () => {
      try {
        const execute = (receiptId: string) => input.terminal.run(
          { command: record.command, directory: record.directory },
          {
            signal: record.controller.signal,
            timeoutMs: AGENT_COMMAND_MAX_TIMEOUT_MS,
            backgroundJob: true,
            ...(input.preparedToolchain ? { preparedToolchain: input.preparedToolchain } : {}),
            onBackgroundToolchainSetup: async (supervisorJobId, setup) => {
              await persistSupervisorReference(supervisorJobId, 'setup', setup);
            },
            onBackgroundCommand: async (supervisorJobId, preparedToolchain) => {
              await persistSupervisorReference(supervisorJobId, 'command', undefined, preparedToolchain);
            },
            ...(input.readOnly ? { readOnly: true } : {}),
            onOutput: (channel, text) => captureOutput(record, channel, text, publish),
            receipt: {
                id: receiptId,
              onStep: (step) => {
                record.step = step;
                if (step.state === 'running') setState(record, 'running');
                publish(record);
                try { input.onStep?.(step); } catch { /* UI progress must not alter command execution. */ }
              },
            },
          },
        );
        let result = await execute(record.id);
        if (result.sandboxProcessNotStarted === true && result.started === false
          && result.exitCode === null && !result.timedOut && !result.cancelled
          && result.error && !record.controller.signal.aborted) {
          result = await execute(`${record.id}:sandbox-not-started-retry`);
        }
        flushOutput(record, publish);
        record.result = result;
        setState(record, stateFromResult(result));
        record.error = result.error;
      } catch {
        flushOutput(record, publish);
        setState(record, 'unknown');
        record.error = '沙箱没有返回可确认的结束状态。';
      } finally {
        record.toolchainPhase = 'finished';
        record.stopSignal?.removeEventListener('abort', record.onRunStop || onRunStop);
        record.stopSignal = undefined;
        record.onRunStop = undefined;
        publish(record);
        await persistNow(record);
        if (record.durable && record.supervisorJobId
          && ['succeeded', 'failed', 'timed_out', 'cancelled'].includes(record.state)) {
          const acknowledged = await acknowledgeSupervisorJob({ id: record.supervisorJobId }).catch(() => false);
          if (acknowledged) record.supervisorAttached = false;
        }
      }
    };
    void run();
  }

  async function resumePreparedCommand(record: LiveProjectJob, terminal?: AgentProjectTerminalPort) {
    if (!terminal || record.toolchainPhase !== 'prepared') return;
    if (record.resumePromise) return await record.resumePromise;
    const resume = (async () => {
      const setup = record.toolchainSetup;
      const rootDirectory = record.toolchainRootDirectory;
      if (!setup || !rootDirectory) {
        record.toolchainPhase = 'finished';
        record.state = 'unknown';
        record.error = '工具链准备记录不完整；原命令没有重放。';
        publish(record);
        await persistNow(record);
        return;
      }
      const selected = terminal.validateDirectory(record.directory, terminal.listAuthorizedRoots());
      if (!selected.ok || selected.directory !== record.directory) {
        record.toolchainPhase = 'finished';
        record.state = 'failed';
        record.error = '项目授权已变化；工具链已经准备，但原命令没有重放。';
        publish(record);
        await persistNow(record);
        return;
      }
      const retryId = record.id + ':' + setup.kind + '-retry';
      const preparedToolchain = { kind: setup.kind, rootDirectory, supervisorJobId: retryId } as const;
      record.toolchainPhase = 'command';
      record.supervisorJobId = retryId;
      record.supervisorVersion = undefined;
      record.supervisorAttached = false;
      record.error = undefined;
      publish(record);
      await persistNow(record);
      if (!record.durable) {
        record.toolchainPhase = 'prepared';
        record.error = '任务状态未能可靠保存；原命令没有重放。';
        publish(record);
        return;
      }
      launchTerminalRun(record, { terminal, preparedToolchain });
    })();
    record.resumePromise = resume;
    try {
      await resume;
    } finally {
      if (record.resumePromise === resume) record.resumePromise = undefined;
    }
  }

  return {
    ready: ensureReady,
    async start(input) {
      await ensureReady();
      await prune();
      if (!input.owner || input.owner.length > 256 || !isValidAgentProjectTerminalCommand(input.command)) {
        throw new Error('终端后台任务参数无效。');
      }
      if (input.executionKey !== undefined
        && (input.executionKey.length === 0 || input.executionKey.length > 256 || /[\u0000-\u001f]/u.test(input.executionKey))) {
        throw new Error('终端任务执行标识无效。');
      }
      const authorizedRoots = input.terminal.listAuthorizedRoots();
      const selected = input.terminal.validateDirectory(input.directory, authorizedRoots);
      if (!selected.ok || selected.directory !== input.directory) throw new Error('当前项目授权已失效；任务没有启动。');

      const ownerHash = ownerDigest(input.owner);
      const id = input.executionKey
        ? createHash('sha256').update('project-terminal-job:v1\0').update(ownerHash).update('\0').update(input.executionKey).digest('hex')
        : randomUUID();
      const pending = startingJobs.get(id);
      if (pending) {
        const job = await pending;
        if (job.command !== input.command || job.directory !== input.directory) {
          throw new Error('终端任务执行标识已绑定到其他命令；为避免重复执行，任务没有启动。');
        }
        return job;
      }
      const existing = jobs.get(id);
      if (existing) {
        if (existing.ownerHash !== ownerHash || existing.command !== input.command || existing.directory !== input.directory) {
          throw new Error('终端任务执行标识已绑定到其他命令；为避免重复执行，任务没有启动。');
        }
        return snapshot(existing);
      }
      const create = async () => {
        const active = [...jobs.values()].filter((job) => job.state === 'starting' || job.state === 'running' || job.state === 'cancelling');
        if (active.length >= MAX_ACTIVE_JOBS
          || active.filter((job) => job.ownerHash === ownerHash).length >= MAX_ACTIVE_JOBS_PER_OWNER) {
          throw new Error('后台终端任务数量已达上限，请先查看或停止已有任务。');
        }

        const createdAt = now();
        const record: LiveProjectJob = {
          ownerHash,
          id,
          command: input.command,
          directory: input.directory,
          state: 'starting',
          version: 0,
          createdAt,
          updatedAt: createdAt,
          durable: false,
          detached: false,
          controller: new AbortController(),
          stopSignal: input.stopSignal,
          waiters: new Set(),
          output: new ProjectTerminalOutputRing(),
          outputStreams: {
            stdout: { pending: '', discardUntilNewline: false },
            stderr: { pending: '', discardUntilNewline: false },
          },
          persistChain: Promise.resolve(),
        };
        const inserted = await repository.insert(storedJob(record));
        if (!inserted.created) {
          const concurrent = jobs.get(id);
          if (concurrent && concurrent.ownerHash === ownerHash && concurrent.command === input.command && concurrent.directory === input.directory) {
            return snapshot(concurrent);
          }
          throw new Error('后台终端任务 ID 冲突；任务没有启动。');
        }
        record.durable = true;
        jobs.set(record.id, record);
        launchTerminalRun(record, {
          terminal: input.terminal,
          ...(input.readOnly ? { readOnly: true } : {}),
          ...(input.stopSignal ? { stopSignal: input.stopSignal } : {}),
          ...(input.onStep ? { onStep: input.onStep } : {}),
        });
        return snapshot(record);
      };
      const creation = Promise.resolve().then(create);
      if (input.executionKey) startingJobs.set(id, creation);
      try {
        return await creation;
      } finally {
        if (startingJobs.get(id) === creation) startingJobs.delete(id);
      }
    },
    async list(input) {
      await ensureReady();
      await prune();
      const records = [...jobs.values()]
        .filter((job) => job.ownerHash === ownerDigest(input.owner) && job.directory === input.directory)
        .sort((left, right) => right.createdAt - left.createdAt);
      await Promise.all(records.map((record) => syncSupervisor(record)));
      if (input.terminal) await Promise.all(records.map((record) => resumePreparedCommand(record, input.terminal)));
      return records.map(snapshot);
    },
    async read(input) {
      await ensureReady();
      await prune();
      const record = owned(input.owner, input.jobId, input.directory);
      if (record) {
        await syncSupervisor(record);
        await resumePreparedCommand(record, input.terminal);
      }
      return record ? snapshot(record) : null;
    },
    async readOutput(input) {
      await ensureReady();
      await prune();
      const record = owned(input.owner, input.jobId, input.directory);
      if (!record || !Number.isSafeInteger(input.from) || input.from < 0) return null;
      await syncSupervisor(record);
      return record.output.readFrom(input.from);
    },
    async wait(input) {
      await ensureReady();
      await prune();
      const record = owned(input.owner, input.jobId, input.directory);
      if (!record) return null;
      await waitForJobChange(record, input.afterVersion, input.timeoutMs, input.signal);
      await resumePreparedCommand(record, input.terminal);
      return snapshot(record);
    },
    async detach(input) {
      await ensureReady();
      await prune();
      const record = owned(input.owner, input.jobId, input.directory);
      if (!record) return null;
      if (record.detached) return snapshot(record);
      if (record.state !== 'running') throw new Error('只有已确认启动且仍在运行的任务可以脱离本轮。');
      const evidence = input.readinessEvidence.trim();
      if (evidence.length < 8 || evidence.length > 240 || /[\u0000-\u001f]/u.test(evidence)) {
        throw new Error('就绪证据长度无效；请提供 8–240 个字符的实际输出片段。');
      }
      if (!/(?:\bready\b|\blistening\b|\bstarted\b|\bavailable\b|\bserving\b|已就绪|就绪|正在监听|开始监听|已启动|启动成功|可访问)/iu.test(evidence)) {
        throw new Error('就绪证据必须明确表明服务已就绪、已启动或正在监听。');
      }
      const retainedOutput = record.output.snapshot().chunks.map((chunk) => chunk.text).join('');
      if (!retainedOutput.includes(evidence)) {
        throw new Error('就绪证据必须与本任务当前保留的脱敏终端输出完全匹配。');
      }
      record.detached = true;
      publish(record);
      await persistNow(record);
      if (!record.durable || record.state !== 'running') {
        record.detached = false;
        publish(record);
        await persistNow(record);
        throw new Error('任务状态未能可靠保存，暂未脱离本轮。');
      }
      if (record.stopSignal && record.onRunStop) record.stopSignal.removeEventListener('abort', record.onRunStop);
      record.stopSignal = undefined;
      record.onRunStop = undefined;
      return snapshot(record);
    },
    async cancel(input) {
      await ensureReady();
      await prune();
      const record = owned(input.owner, input.jobId, input.directory);
      if (!record) return null;
      await syncSupervisor(record);
      if (isTerminal(record.state) && !record.supervisorAttached) return snapshot(record);
      if (record.supervisorAttached && record.supervisorJobId) {
        if (!isTerminal(record.state)) {
          setState(record, 'cancelling');
          publish(record);
        }
        await cancelSupervisorJob({ id: record.supervisorJobId }).catch(() => null);
        const deadline = Date.now() + CANCEL_CONFIRM_MS;
        while (record.supervisorAttached && Date.now() < deadline) {
          await syncSupervisor(record);
          if (isConfirmedSupervisorTerminal(record.state as AgentProjectTerminalSupervisorSnapshot['state'])) break;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        if (record.supervisorAttached && !isConfirmedSupervisorTerminal(record.state as AgentProjectTerminalSupervisorSnapshot['state'])) {
          record.error = '系统沙箱尚未确认任务已停止。';
          publish(record);
          await persistNow(record);
        }
        return snapshot(record);
      }
      if (isTerminal(record.state)) return snapshot(record);
      setState(record, 'cancelling');
      record.controller.abort(new Error('AGENT_PROJECT_TERMINAL_JOB_CANCELLED'));
      publish(record);
      let waiter: (() => void) | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        new Promise<void>((resolve) => {
          const notify = () => {
            if (isTerminal(record.state)) resolve();
            else record.waiters.add(notify);
          };
          waiter = notify;
          notify();
        }),
        new Promise<void>((resolve) => { timer = setTimeout(resolve, CANCEL_CONFIRM_MS); }),
      ]);
      if (timer) clearTimeout(timer);
      if (waiter) record.waiters.delete(waiter);
      if (!isTerminal(record.state)) {
        record.error = '系统沙箱尚未确认任务已停止。';
        publish(record);
        await persistNow(record);
      }
      return snapshot(record);
    },
  };
}

/** Supervised commands can be reattached after API restarts; any missing supervisor state remains explicitly unknown. */
export const projectTerminalJobsPort = createProjectTerminalJobsPort();
