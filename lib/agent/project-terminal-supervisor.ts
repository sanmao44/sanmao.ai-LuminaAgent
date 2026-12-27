import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import { StringDecoder } from 'node:string_decoder';
import type {
  AgentProjectTerminalSupervisorRpcRequest,
  AgentProjectTerminalSupervisorRpcResponse,
  AgentProjectTerminalSupervisorSnapshot,
  AgentProjectTerminalSupervisorSpawnRequest,
  AgentProjectTerminalSupervisorJobRequest,
  AgentProjectTerminalSupervisorToolchainSetup,
  AgentProjectTerminalSupervisorState,
} from '@/packages/contracts/project-terminal';
import { ProjectTerminalOutputRing } from './project-terminal-output-ring.ts';
import { projectTerminalReadonlyPaths } from './project-terminal-sandbox-policy.ts';

type MxcSdk = typeof import('@microsoft/mxc-sdk/v1');
type MxcRuntime = Pick<MxcSdk, 'probe' | 'spawn' | 'policy'>;
type MxcProcess = Awaited<ReturnType<MxcSdk['spawn']>>;

const MAX_RPC_BYTES = 8 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 512 * 1024;
const MAX_ACTIVE_JOBS = 12;
const MAX_RETAINED_JOBS = 160;
const MAX_TERMINAL_AGE_MS = 24 * 60 * 60 * 1_000;
const MAX_WAIT_MS = 30_000;
const PREFLIGHT_TTL_MS = 15_000;

type SupervisorJob = {
  id: string;
  fingerprint: string;
  state: AgentProjectTerminalSupervisorState;
  version: number;
  createdAt: number;
  updatedAt: number;
  processId?: number;
  warnings: boolean;
  output: ProjectTerminalOutputRing;
  handle?: MxcProcess;
  setupController?: AbortController;
  result?: { exitCode: number | null; timedOut: boolean; cancelled: boolean; durationMs: number; toolchainRootDirectory?: string };
  error?: string;
  retainUntilAck: boolean;
  cancelRequested: boolean;
  acknowledged: boolean;
  waiters: Set<() => void>;
  decoders: { stdout: StringDecoder; stderr: StringDecoder };
};

type Preflight = { ready: boolean; warningCount: number; error: boolean; expiresAt: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function validSandboxRequest(value: unknown): value is AgentProjectTerminalSupervisorSpawnRequest {
  if (!isRecord(value) || typeof value.command !== 'string' || value.command.length < 1 || value.command.length > 32_000
    || typeof value.workingDirectory !== 'string' || value.workingDirectory.length < 1 || value.workingDirectory.length > 32_768
    || !Number.isSafeInteger(value.timeoutMs) || (value.timeoutMs as number) < 1 || (value.timeoutMs as number) > 7 * 24 * 60 * 60 * 1_000
    || value.inheritDefaultEnvironment !== false || !isRecord(value.containment) || value.containment.type !== 'process'
    || !isRecord(value.filesystem) || !Array.isArray(value.filesystem.readwritePaths) || !Array.isArray(value.filesystem.readonlyPaths)
    || !isRecord(value.network) || !isRecord(value.network.egress) || value.network.egress.default !== 'deny'
    || !isRecord(value.network.ingress) || value.network.ingress.default !== 'deny' || value.network.ingress.hostLoopback !== 'deny'
    || !isRecord(value.ui) || value.ui.clipboard !== 'none' || value.ui.allowInputInjection !== false
    || !isRecord(value.environment)) return false;
  const paths = [...value.filesystem.readwritePaths, ...value.filesystem.readonlyPaths];
  if (paths.length > 96 || paths.some((entry) => typeof entry !== 'string' || entry.length < 1 || entry.length > 32_768)) return false;
  if (Object.values(value.environment).some((entry) => entry !== undefined && typeof entry !== 'string')) return false;
  const egress = value.network.egress;
  if (egress.allow !== undefined) {
    if (!Array.isArray(egress.allow) || egress.allow.length > 16) return false;
    for (const rule of egress.allow) {
      if (!isRecord(rule) || !Array.isArray(rule.ports) || rule.ports.length > 16) return false;
      for (const port of rule.ports) {
        if (!isRecord(port) || (port.protocol !== 'tcp' && port.protocol !== 'udp')
          || !Number.isSafeInteger(port.port) || (port.port as number) < 1 || (port.port as number) > 65_535) return false;
      }
    }
  }
  return true;
}

function validToolchainSetup(value: unknown): value is AgentProjectTerminalSupervisorToolchainSetup {
  if (!isRecord(value) || typeof value.kind !== 'string') return false;
  if (value.kind === 'python') return value.requestedMinor === undefined
    || (typeof value.requestedMinor === 'string' && /^\d{1,2}$/u.test(value.requestedMinor));
  if (value.kind === 'go') return true;
  if (value.kind === 'dotnet') return value.sdkVersion === undefined
    || (typeof value.sdkVersion === 'string' && /^\d{1,3}\.\d{1,3}\.\d{1,4}$/u.test(value.sdkVersion));
  if (value.kind === 'java') return value.featureVersion === undefined
    || (typeof value.featureVersion === 'string' && /^\d{1,3}$/u.test(value.featureVersion));
  if (value.kind !== 'rust' || typeof value.channel !== 'string' || value.channel.length > 32
    || !/^(?:stable|beta|nightly|\d{1,3}\.\d{1,3}(?:\.\d{1,3})?|(?:stable|beta|nightly)-\d{4}-\d{2}-\d{2})$/u.test(value.channel)
    || !Array.isArray(value.components) || value.components.length > 16
    || !Array.isArray(value.targets) || value.targets.length > 32) return false;
  const validItems = (items: unknown[]) => items.every((item) => typeof item === 'string'
    && item.length <= 64 && /^[A-Za-z0-9._-]+$/u.test(item));
  return validItems(value.components) && validItems(value.targets);
}

function validJobRequest(value: unknown): value is AgentProjectTerminalSupervisorJobRequest {
  if (!isRecord(value) || typeof value.kind !== 'string') return false;
  if (value.kind === 'sandbox') return validSandboxRequest(value.request);
  return value.kind === 'toolchain_setup' && validToolchainSetup(value.setup);
}

function requestFingerprint(request: AgentProjectTerminalSupervisorJobRequest | AgentProjectTerminalSupervisorSpawnRequest) {
  return createHash('sha256').update(JSON.stringify(request)).digest('hex');
}

function isTerminal(state: AgentProjectTerminalSupervisorState) {
  return state === 'succeeded' || state === 'failed' || state === 'timed_out' || state === 'cancelled' || state === 'unknown';
}

function responseError(errorCode: string, error: string): AgentProjectTerminalSupervisorRpcResponse {
  return { ok: false, errorCode, error };
}

function safeId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128
    && /^[A-Za-z0-9._:-]+$/u.test(value);
}

function sanitizedPreflight(value: Awaited<ReturnType<MxcRuntime['probe']>>): Omit<Preflight, 'expiresAt'> {
  const warningCount = Array.isArray(value.warnings) ? value.warnings.length : 0;
  return { ready: Boolean(value.tier) && !value.error && warningCount === 0, warningCount, error: Boolean(value.error) };
}

function withDiscoveredToolPaths(runtime: MxcRuntime, request: AgentProjectTerminalSupervisorSpawnRequest) {
  const discovered = runtime.policy.filesystem.getAvailableToolsPolicy(
    request.environment,
    process.platform === 'win32' ? { containerType: 'processcontainer' } : undefined,
  );
  return {
    ...request,
    filesystem: {
      ...request.filesystem,
      readonlyPaths: projectTerminalReadonlyPaths(
        [...request.filesystem.readonlyPaths, ...discovered.readonlyPaths],
        request.filesystem.readwritePaths,
      ),
    },
  };
}

function snapshot(job: SupervisorJob, outputOffset = 0): AgentProjectTerminalSupervisorSnapshot {
  return {
    id: job.id,
    state: job.state,
    version: job.version,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(job.processId && job.processId > 0 ? { processId: job.processId } : {}),
    warnings: job.warnings,
    output: job.output.readFrom(outputOffset),
    ...(job.result ? { result: { ...job.result } } : {}),
    ...(job.error ? { error: job.error } : {}),
  };
}

export function createProjectTerminalSupervisorService(input: {
  runtime: MxcRuntime;
  now?: () => number;
  maxOutputBytes?: number;
  maxActiveJobs?: number;
  maxRetainedJobs?: number;
  prepareToolchain?: (setup: AgentProjectTerminalSupervisorToolchainSetup, input: {
    signal: AbortSignal;
    onProgress: (progress: { stage: string; version: string; downloadedBytes?: number; totalBytes?: number }) => void;
  }) => Promise<{ rootDirectory: string }>;
}) {
  const now = input.now || Date.now;
  const maxOutputBytes = input.maxOutputBytes ?? MAX_OUTPUT_BYTES;
  const maxActiveJobs = input.maxActiveJobs ?? MAX_ACTIVE_JOBS;
  const maxRetainedJobs = input.maxRetainedJobs ?? MAX_RETAINED_JOBS;
  const jobs = new Map<string, SupervisorJob>();
  const preflights = new Map<string, Preflight>();
  let latestActivityAt = now();

  function changed(job: SupervisorJob) {
    job.version += 1;
    job.updatedAt = now();
    const waiters = [...job.waiters];
    job.waiters.clear();
    for (const wake of waiters) wake();
  }

  function appendOutput(job: SupervisorJob, channel: 'stdout' | 'stderr', text: string) {
    if (!text) return;
    job.output.append(text, { channel }, maxOutputBytes);
    changed(job);
  }

  function startStreamCapture(job: SupervisorJob, handle: MxcProcess) {
    handle.standardOutput?.on('data', (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      appendOutput(job, 'stdout', job.decoders.stdout.write(buffer));
    });
    handle.standardError?.on('data', (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      appendOutput(job, 'stderr', job.decoders.stderr.write(buffer));
    });
  }

  async function getPreflight(request: AgentProjectTerminalSupervisorSpawnRequest) {
    const key = requestFingerprint(request);
    const cached = preflights.get(key);
    if (cached && cached.expiresAt > now()) return cached;
    const raw = await input.runtime.probe(request as Parameters<MxcRuntime['probe']>[0]);
    const result = sanitizedPreflight(raw);
    const value = { ...result, expiresAt: now() + PREFLIGHT_TTL_MS };
    preflights.set(key, value);
    return value;
  }

  async function run(job: SupervisorJob, request: AgentProjectTerminalSupervisorJobRequest) {
    const startedAt = now();
    let handle: MxcProcess | undefined;
    if (request.kind === 'toolchain_setup') {
      const controller = new AbortController();
      job.setupController = controller;
      job.state = 'running';
      changed(job);
      try {
        if (!input.prepareToolchain) throw new Error('终端监督进程未配置运行时准备能力。');
        const prepared = await input.prepareToolchain(request.setup, {
          signal: controller.signal,
          onProgress: (progress) => {
            if (!progress || typeof progress.stage !== 'string' || typeof progress.version !== 'string') return;
            const event = {
              event: 'toolchain_progress', stage: progress.stage.slice(0, 32), version: progress.version.slice(0, 48),
              ...(Number.isSafeInteger(progress.downloadedBytes) && (progress.downloadedBytes as number) >= 0
                ? { downloadedBytes: progress.downloadedBytes } : {}),
              ...(Number.isSafeInteger(progress.totalBytes) && (progress.totalBytes as number) >= 0
                ? { totalBytes: progress.totalBytes } : {}),
            };
            appendOutput(job, 'stdout', `${JSON.stringify(event)}\n`);
          },
        });
        if (!prepared || typeof prepared.rootDirectory !== 'string' || prepared.rootDirectory.length < 1
          || prepared.rootDirectory.length > 32_768) throw new Error('工具链准备没有返回有效的私有安装目录。');
        job.result = {
          exitCode: 0,
          timedOut: false,
          cancelled: false,
          durationMs: Math.max(0, now() - startedAt),
          toolchainRootDirectory: prepared.rootDirectory,
        };
        job.state = 'succeeded';
      } catch (error) {
        const cancelled = controller.signal.aborted || job.cancelRequested;
        const detail = error instanceof Error ? error.message : '工具链准备失败。';
        job.error = detail.slice(0, 2_000);
        job.result = { exitCode: cancelled ? null : 1, timedOut: false, cancelled, durationMs: Math.max(0, now() - startedAt) };
        job.state = cancelled ? 'cancelled' : 'failed';
      } finally {
        job.setupController = undefined;
        changed(job);
      }
      return;
    }
    const sandboxRequest = withDiscoveredToolPaths(input.runtime, request.request);
    try {
      const preflight = await getPreflight(sandboxRequest);
      if (!preflight.ready) {
        job.state = 'failed';
        job.error = preflight.warningCount > 0
          ? '操作系统沙箱策略检查未通过，命令没有启动。'
          : '操作系统沙箱预检未通过，命令没有启动。';
        changed(job);
        return;
      }
      handle = await input.runtime.spawn(sandboxRequest as Parameters<MxcRuntime['spawn']>[0]);
      job.handle = handle;
      job.processId = handle.id;
      job.warnings = handle.warnings.length > 0;
      job.state = 'running';
      changed(job);
      startStreamCapture(job, handle);
      if (job.cancelRequested || job.warnings) handle.kill();
      const waitResult = await handle.wait();
      appendOutput(job, 'stdout', job.decoders.stdout.end());
      appendOutput(job, 'stderr', job.decoders.stderr.end());
      job.warnings = handle.warnings.length > 0;
      job.result = {
        exitCode: waitResult.timedOut || job.cancelRequested ? null : waitResult.exitCode,
        timedOut: waitResult.timedOut,
        cancelled: job.cancelRequested,
        durationMs: Math.max(0, now() - startedAt),
      };
      job.state = waitResult.timedOut ? 'timed_out'
        : job.cancelRequested ? 'cancelled'
          : waitResult.exitCode === 0 && !job.warnings ? 'succeeded' : 'failed';
      if (job.warnings) job.error = '沙箱执行期间报告隔离策略警告，命令已终止。';
      changed(job);
    } catch {
      job.state = handle ? 'unknown' : 'failed';
      job.error = handle ? '沙箱结束状态无法确认。' : '安全沙箱启动失败，命令没有启动。';
      job.result = handle ? undefined : { exitCode: null, timedOut: false, cancelled: false, durationMs: Math.max(0, now() - startedAt) };
      changed(job);
    } finally {
      job.handle = undefined;
      try { handle?.dispose(); } catch { /* The terminal outcome remains authoritative. */ }
    }
  }

  async function waitForChange(job: SupervisorJob, afterVersion: number, timeoutMs: number) {
    if (job.version > afterVersion || isTerminal(job.state)) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        job.waiters.delete(finish);
        resolve();
      };
      const timer = setTimeout(finish, Math.max(0, Math.min(MAX_WAIT_MS, timeoutMs)));
      job.waiters.add(finish);
      if (job.version > afterVersion || isTerminal(job.state)) finish();
    });
  }

  async function handle(request: AgentProjectTerminalSupervisorRpcRequest): Promise<AgentProjectTerminalSupervisorRpcResponse> {
    latestActivityAt = now();
    if (!request || request.version !== 1 || typeof request.action !== 'string') {
      return responseError('INVALID_REQUEST', '终端进程服务请求无效。');
    }
    if (request.action === 'probe') {
      if (!validSandboxRequest(request.request)) return responseError('INVALID_SANDBOX_REQUEST', '沙箱启动参数无效。');
      try {
        const result = await getPreflight(withDiscoveredToolPaths(input.runtime, request.request));
        return { ok: true, probe: { ready: result.ready, warningCount: result.warningCount, error: result.error } };
      } catch {
        return { ok: true, probe: { ready: false, warningCount: 0, error: true } };
      }
    }
    if (request.action === 'list_unacked') {
      return { ok: true, jobs: [...jobs.values()].filter((job) => job.retainUntilAck && !job.acknowledged).map((job) => job.id) };
    }
    if (!safeId(request.id)) return responseError('INVALID_JOB_ID', '终端进程任务 ID 无效。');
    if (request.action === 'start') {
      if (!validJobRequest(request.request) || typeof request.retainUntilAck !== 'boolean') {
        return responseError('INVALID_SANDBOX_REQUEST', '监督任务参数无效。');
      }
      const fingerprint = requestFingerprint(request.request);
      const current = jobs.get(request.id);
      if (current) {
        if (current.fingerprint !== fingerprint) return responseError('IDEMPOTENCY_CONFLICT', '相同任务 ID 对应不同命令，已拒绝重复启动。');
        return { ok: true, job: snapshot(current) };
      }
      const activeCount = [...jobs.values()].filter((job) => !isTerminal(job.state)).length;
      if (activeCount >= maxActiveJobs) return responseError('ACTIVE_LIMIT', '终端后台任务数量已达上限。');
      if (jobs.size >= maxRetainedJobs) {
        const removable = [...jobs.values()].filter((job) => isTerminal(job.state) && job.acknowledged)
          .sort((left, right) => left.updatedAt - right.updatedAt);
        while (jobs.size >= maxRetainedJobs && removable.length) jobs.delete((removable.shift() as SupervisorJob).id);
      }
      if (jobs.size >= maxRetainedJobs) return responseError('RETAINED_LIMIT', '终端任务历史已达上限，未启动新命令。');
      const createdAt = now();
      const job: SupervisorJob = {
        id: request.id,
        fingerprint,
        state: 'starting',
        version: 0,
        createdAt,
        updatedAt: createdAt,
        warnings: false,
        output: new ProjectTerminalOutputRing(),
        retainUntilAck: request.retainUntilAck,
        cancelRequested: false,
        acknowledged: false,
        waiters: new Set(),
        decoders: { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') },
      };
      jobs.set(job.id, job);
      void run(job, request.request);
      await waitForChange(job, -1, 10_000);
      return { ok: true, job: snapshot(job) };
    }
    const job = jobs.get(request.id);
    if (!job) return responseError('JOB_NOT_FOUND', '终端进程任务不存在或已过期。');
    if (request.action === 'snapshot') {
      if (!Number.isSafeInteger(request.outputOffset) || request.outputOffset < 0) {
        return responseError('INVALID_OUTPUT_OFFSET', '终端输出游标无效。');
      }
      return { ok: true, job: snapshot(job, request.outputOffset) };
    }
    if (request.action === 'wait') {
      if (!Number.isSafeInteger(request.outputOffset) || request.outputOffset < 0
        || !Number.isSafeInteger(request.afterVersion) || request.afterVersion < 0
        || !Number.isFinite(request.timeoutMs)) return responseError('INVALID_WAIT', '终端等待参数无效。');
      await waitForChange(job, request.afterVersion, request.timeoutMs);
      return { ok: true, job: snapshot(job, request.outputOffset) };
    }
    if (request.action === 'cancel') {
      if (!isTerminal(job.state)) {
        job.cancelRequested = true;
        try {
          if (job.handle) job.handle.kill();
          else if (job.setupController) job.setupController.abort(new Error('终端工具链准备已取消。'));
          else throw new Error('任务没有可取消的活动进程。');
        } catch {
          job.state = 'unknown';
          job.error = '监督进程没有确认任务已停止。';
        }
        changed(job);
      }
      return { ok: true, job: snapshot(job) };
    }
    if (request.action === 'ack') {
      if (!isTerminal(job.state)) return responseError('JOB_ACTIVE', '运行中的终端任务不能确认归档。');
      job.acknowledged = true;
      jobs.delete(job.id);
      return { ok: true };
    }
    return responseError('INVALID_ACTION', '终端进程服务操作无效。');
  }

  return {
    handle,
    activeCount: () => [...jobs.values()].filter((job) => !isTerminal(job.state)).length,
    pendingAckCount: () => [...jobs.values()].filter((job) => job.retainUntilAck && !job.acknowledged).length,
    retainedCount: () => jobs.size,
    latestActivity: () => latestActivityAt,
  };
}

function authMatches(expected: string, received: string) {
  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(received);
  return expectedBytes.length === receivedBytes.length && timingSafeEqual(expectedBytes, receivedBytes);
}

export function createProjectTerminalSupervisorServer(input: {
  address: string;
  token: string;
  runtime: MxcRuntime;
  now?: () => number;
  idleTimeoutMs?: number;
  prepareToolchain?: Parameters<typeof createProjectTerminalSupervisorService>[0]['prepareToolchain'];
}): { server: Server; service: ReturnType<typeof createProjectTerminalSupervisorService>; listening: Promise<void> } {
  const service = createProjectTerminalSupervisorService({ runtime: input.runtime, now: input.now, prepareToolchain: input.prepareToolchain });
  const server = createServer((socket: Socket) => {
    let body = '';
    let settled = false;
    socket.setEncoding('utf8');
    const reject = (errorCode: string, error: string) => {
      if (settled) return;
      settled = true;
      socket.end(`${JSON.stringify(responseError(errorCode, error))}\n`);
    };
    socket.on('data', (chunk) => {
      if (settled) return;
      body += chunk;
      if (Buffer.byteLength(body, 'utf8') > MAX_RPC_BYTES) return reject('REQUEST_TOO_LARGE', '终端进程服务请求超过大小限制。');
      const newline = body.indexOf('\n');
      if (newline < 0) return;
      let payload: unknown;
      try { payload = JSON.parse(body.slice(0, newline)); } catch { return reject('INVALID_JSON', '终端进程服务请求格式无效。'); }
      if (!isRecord(payload) || typeof payload.token !== 'string' || !authMatches(input.token, payload.token)) {
        return reject('UNAUTHORIZED', '终端进程服务身份校验失败。');
      }
      settled = true;
      void service.handle(payload as unknown as AgentProjectTerminalSupervisorRpcRequest).then((result) => {
        if (!socket.destroyed) socket.end(`${JSON.stringify(result)}\n`);
      }).catch(() => {
        if (!socket.destroyed) socket.end(`${JSON.stringify(responseError('SUPERVISOR_ERROR', '终端进程服务暂时无法处理请求。'))}\n`);
      });
    });
    socket.on('error', () => undefined);
  });
  const listening = new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(input.address, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const idleTimeoutMs = Math.max(5_000, input.idleTimeoutMs ?? 24 * 60 * 60 * 1_000);
  const timer = setInterval(() => {
    const idleFor = Date.now() - service.latestActivity();
    if (service.activeCount() === 0 && service.pendingAckCount() === 0 && service.retainedCount() === 0 && idleFor >= idleTimeoutMs) {
      clearInterval(timer);
      server.close();
    }
  }, Math.min(60_000, idleTimeoutMs));
  timer.unref?.();
  return { server, service, listening };
}
