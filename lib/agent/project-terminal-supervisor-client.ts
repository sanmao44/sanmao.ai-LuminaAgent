import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn as spawnProcess, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';

import type {
  AgentProjectTerminalSupervisorRpcRequest,
  AgentProjectTerminalSupervisorRpcResponse,
  AgentProjectTerminalSupervisorSnapshot,
  AgentProjectTerminalSupervisorJobRequest,
} from '@/packages/contracts/project-terminal';
import { resolveLocalDataDir } from '@/lib/data-paths';

type MxcSdk = typeof import('@microsoft/mxc-sdk/v1');
type MxcProcess = Awaited<ReturnType<MxcSdk['spawn']>>;
type WaitResult = Awaited<ReturnType<MxcProcess['wait']>>;
type WithoutSupervisorAuth<T> = T extends { version: 1; token: string } ? Omit<T, 'version' | 'token'> : never;
type SupervisorRpcInput = WithoutSupervisorAuth<AgentProjectTerminalSupervisorRpcRequest>;
type ProjectTerminalSupervisorProcess = Pick<MxcProcess, 'standardOutput' | 'standardError' | 'warnings' | 'wait' | 'kill' | 'dispose'>;

const MAX_RPC_BYTES = 8 * 1024 * 1024;
const SOCKET_CONNECT_TIMEOUT_MS = 1_500;
const STARTUP_TIMEOUT_MS = 20_000;
const REQUEST_TIMEOUT_MS = 35_000;
const PROCESS_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/u;
type SupervisorPaths = { dataDirectory: string; address: string; tokenPath: string; pidPath: string; scriptPath: string; root: string };

function normalizedDirectory(value: string) {
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

export function projectTerminalSupervisorPaths(dataDirectory = resolveLocalDataDir(), root = process.cwd()): SupervisorPaths {
  const resolvedDataDirectory = path.resolve(dataDirectory);
  const suffix = createHashForDataDirectory(resolvedDataDirectory);
  return {
    dataDirectory: resolvedDataDirectory,
    address: process.platform === 'win32'
      ? `\\\\.\\pipe\\sanmao-terminal-${suffix}`
      : path.join(os.tmpdir(), `sanmao-terminal-${suffix}.sock`),
    tokenPath: path.join(resolvedDataDirectory, 'project-terminal-supervisor.token'),
    pidPath: path.join(resolvedDataDirectory, 'project-terminal-supervisor.pid'),
    scriptPath: path.join(root, 'scripts', 'project-terminal-supervisor.mjs'),
    root,
  };
}

function createHashForDataDirectory(value: string) {
  return createHash('sha256').update(normalizedDirectory(value)).digest('hex').slice(0, 24);
}
function ensureToken(tokenPath: string) {
  mkdirSync(path.dirname(tokenPath), { recursive: true });
  try {
    const token = randomBytes(32).toString('hex');
    const descriptor = openSync(tokenPath, 'wx', 0o600);
    try { writeFileSync(descriptor, `${token}\n`, 'utf8'); } finally { closeSync(descriptor); }
  } catch (error) {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'EEXIST') throw error;
  }
  const metadata = lstatSync(tokenPath);
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > 256) {
    throw new Error('终端进程服务密钥文件无效。');
  }
  const token = readFileSync(tokenPath, 'utf8').trim();
  if (!/^[a-f0-9]{64}$/u.test(token)) throw new Error('终端进程服务密钥格式无效。');
  return token;
}

function pidMarker(pidPath: string): { pid: number; instanceId?: string } | null {
  try {
    const metadata = lstatSync(pidPath);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > 1_024) return null;
    const parsed: unknown = JSON.parse(readFileSync(pidPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const marker = parsed as { pid?: unknown; instanceId?: unknown };
    if (!Number.isSafeInteger(marker.pid) || (marker.pid as number) <= 0) return null;
    return {
      pid: marker.pid as number,
      ...(typeof marker.instanceId === 'string' && /^[a-f0-9-]{36}$/u.test(marker.instanceId)
        ? { instanceId: marker.instanceId } : {}),
    };
  } catch { return null; }
}

function isProcessAlive(pid: number) {
  try { process.kill(pid, 0); return true; } catch (error) {
    return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'EPERM');
  }
}

function removeStaleSocket(address: string, pidPath: string) {
  if (process.platform === 'win32') return;
  const marker = pidMarker(pidPath);
  if (marker && isProcessAlive(marker.pid)) return;
  try {
    const metadata = lstatSync(address);
    if (metadata.isSocket()) rmSync(address);
  } catch { /* No stale endpoint. */ }
}

function probeConnection(address: string, timeoutMs = SOCKET_CONNECT_TIMEOUT_MS) {
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const socket = net.createConnection(address);
    const timer = setTimeout(() => finish(false), timeoutMs);
    const finish = (connected: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(connected);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

function exchange(address: string, request: AgentProjectTerminalSupervisorRpcRequest): Promise<AgentProjectTerminalSupervisorRpcResponse> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(address);
    let body = '';
    let settled = false;
    const finish = (error?: Error, response?: AgentProjectTerminalSupervisorRpcResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error);
      else if (response) resolve(response);
      else reject(new Error('终端进程服务没有返回有效结果。'));
    };
    const timer = setTimeout(() => finish(Object.assign(new Error('终端进程服务响应超时。'), { code: 'TERMINAL_RPC_TIMEOUT' })), REQUEST_TIMEOUT_MS);
    socket.once('close', () => {
      if (!settled) finish(Object.assign(new Error('终端进程服务在返回回执前关闭了连接。'), { code: 'TERMINAL_RPC_CLOSED' }));
    });
    socket.once('connect', () => socket.write(`${JSON.stringify(request)}\n`));
    socket.on('data', (chunk) => {
      body += chunk.toString('utf8');
      if (Buffer.byteLength(body, 'utf8') > MAX_RPC_BYTES) return finish(new Error('终端进程服务响应超过大小限制。'));
      const newline = body.indexOf('\n');
      if (newline < 0) return;
      let parsed: unknown;
      try { parsed = JSON.parse(body.slice(0, newline)); } catch {
        return finish(new Error('终端进程服务响应格式无效。'));
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof (parsed as { ok?: unknown }).ok !== 'boolean') {
        return finish(new Error('终端进程服务响应结构无效。'));
      }
      finish(undefined, parsed as AgentProjectTerminalSupervisorRpcResponse);
    });
    socket.once('error', (error) => finish(error));
  });
}

const startPromises = new Map<string, Promise<{ paths: SupervisorPaths; token: string } | null>>();

async function waitForSupervisor(paths: SupervisorPaths, token: string, allowStart: boolean) {
  if (await probeConnection(paths.address)) return { paths, token };
  if (!allowStart) return null;

  const marker = pidMarker(paths.pidPath);
  if (marker && isProcessAlive(marker.pid)) {
    const deadline = Date.now() + STARTUP_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (await probeConnection(paths.address)) return { paths, token };
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error('终端监督进程仍在运行但无法连接；未启动第二个进程。');
  }

  removeStaleSocket(paths.address, paths.pidPath);
  const staleMarker = pidMarker(paths.pidPath);
  if (!staleMarker && existsSync(paths.pidPath)) {
    const markerMetadata = lstatSync(paths.pidPath);
    if (!markerMetadata.isFile() || markerMetadata.isSymbolicLink()
      || (typeof process.getuid === 'function' && markerMetadata.uid !== process.getuid())) {
      throw new Error('终端监督进程标记文件不安全；未启动第二个监督进程。');
    }
    rmSync(paths.pidPath);
  }
  if (!existsSync(paths.scriptPath)) throw new Error('终端监督进程入口文件不存在。');
  const child: ChildProcess = spawnProcess(process.execPath, [paths.scriptPath, paths.dataDirectory], {
    cwd: paths.root,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();

  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await probeConnection(paths.address)) return { paths, token };
    const currentMarker = pidMarker(paths.pidPath);
    if (currentMarker && !isProcessAlive(currentMarker.pid)) {
      throw new Error('终端监督进程启动后立即退出。');
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error('终端监督进程启动超时；没有重放命令。');
}

async function endpoint(options: { dataDirectory?: string; root?: string; allowStart: boolean }) {
  const paths = projectTerminalSupervisorPaths(options.dataDirectory, options.root);
  const token = ensureToken(paths.tokenPath);
  const current = startPromises.get(paths.address);
  if (current) return await current;
  const starting = waitForSupervisor(paths, token, options.allowStart).finally(() => {
    if (startPromises.get(paths.address) === starting) startPromises.delete(paths.address);
  });
  startPromises.set(paths.address, starting);
  return await starting;
}

async function rpc(
  request: SupervisorRpcInput,
  options: { dataDirectory?: string; root?: string; allowStart?: boolean } = {},
) {
  const service = await endpoint({ ...options, allowStart: options.allowStart ?? true });
  if (!service) return null;
  const response = await exchange(service.paths.address, { ...request, version: 1, token: service.token } as AgentProjectTerminalSupervisorRpcRequest);
  return response;
}

function requireJob(response: AgentProjectTerminalSupervisorRpcResponse | null) {
  if (!response) return null;
  if (!response.ok) {
    const failure = new Error(response.error) as Error & { code: string };
    failure.name = 'ProjectTerminalSupervisorResponseError';
    failure.code = response.errorCode;
    throw failure;
  }
  if (!response.job) {
    const failure = new Error('终端监督进程没有返回任务状态。') as Error & { code: string };
    failure.name = 'ProjectTerminalSupervisorResponseError';
    failure.code = 'INVALID_RESPONSE';
    throw failure;
  }
  return response.job;
}

function sameSupervisorInstance(paths: SupervisorPaths, expected: ReturnType<typeof pidMarker>) {
  if (!expected?.instanceId || !isProcessAlive(expected.pid)) return false;
  const current = pidMarker(paths.pidPath);
  return current?.pid === expected.pid && current.instanceId === expected.instanceId && isProcessAlive(current.pid);
}

async function startSupervisorJob(input: {
  id: string;
  request: AgentProjectTerminalSupervisorJobRequest;
  retainUntilAck: boolean;
}, service: { paths: SupervisorPaths; token: string }) {
  const marker = pidMarker(service.paths.pidPath);
  const startRequest = {
    action: 'start',
    id: input.id,
    request: input.request,
    retainUntilAck: input.retainUntilAck,
  } as const;
  const send = (request: SupervisorRpcInput) => exchange(service.paths.address, {
    ...request,
    version: 1,
    token: service.token,
  } as AgentProjectTerminalSupervisorRpcRequest);
  const snapshot = async () => {
    try { return await send({ action: 'snapshot', id: input.id, outputOffset: 0 }); } catch { return null; }
  };
  const jobFromSnapshot = (response: AgentProjectTerminalSupervisorRpcResponse | null) => {
    if (!response) return null;
    if (response.ok) return response.job || null;
    if (response.errorCode === 'JOB_NOT_FOUND') return null;
    return requireJob(response);
  };

  let response: AgentProjectTerminalSupervisorRpcResponse;
  try {
    response = await send(startRequest);
  } catch (startError) {
    if (!sameSupervisorInstance(service.paths, marker)) throw startError;
    const existing = jobFromSnapshot(await snapshot());
    if (existing) return existing;
    if (!sameSupervisorInstance(service.paths, marker)) throw startError;
    try {
      // The supervisor de-duplicates start requests by ID and request fingerprint.
      // Reusing the same ID recovers a lost acknowledgement without replaying the command.
      response = await send(startRequest);
    } catch (retryError) {
      if (!sameSupervisorInstance(service.paths, marker)) throw retryError;
      const recovered = jobFromSnapshot(await snapshot());
      if (recovered) return recovered;
      throw retryError;
    }
  }
  const job = requireJob(response);
  if (!job) throw new Error('终端监督进程没有返回任务状态。');
  return job;
}

export async function readProjectTerminalSupervisorSnapshot(input: {
  id: string;
  outputOffset?: number;
  dataDirectory?: string;
  root?: string;
}) {
  if (!PROCESS_ID_PATTERN.test(input.id)) return null;
  const response = await rpc({ action: 'snapshot', id: input.id, outputOffset: input.outputOffset ?? 0 }, {
    dataDirectory: input.dataDirectory,
    root: input.root,
    allowStart: false,
  });
  if (!response) return null;
  if (!response.ok) {
    if (response.errorCode === 'JOB_NOT_FOUND') return null;
    throw new Error(response.error);
  }
  return response.job || null;
}

export async function acknowledgeProjectTerminalSupervisorJob(input: {
  id: string;
  dataDirectory?: string;
  root?: string;
}) {
  if (!PROCESS_ID_PATTERN.test(input.id)) return false;
  const response = await rpc({ action: 'ack', id: input.id }, {
    dataDirectory: input.dataDirectory,
    root: input.root,
    allowStart: false,
  });
  return Boolean(response?.ok);
}

export async function cancelProjectTerminalSupervisorJob(input: {
  id: string;
  dataDirectory?: string;
  root?: string;
}) {
  if (!PROCESS_ID_PATTERN.test(input.id)) return null;
  const response = await rpc({ action: 'cancel', id: input.id }, {
    dataDirectory: input.dataDirectory,
    root: input.root,
    allowStart: false,
  });
  return response?.ok ? response.job || null : null;
}

export async function listUnackedProjectTerminalSupervisorJobs(options: { dataDirectory?: string; root?: string } = {}) {
  const response = await rpc({ action: 'list_unacked' }, { ...options, allowStart: false });
  return response?.ok ? response.jobs || [] : [];
}

export async function spawnProjectTerminalSupervisorProcess(input: {
  id: string;
  request: AgentProjectTerminalSupervisorJobRequest;
  retainUntilAck: boolean;
  dataDirectory?: string;
  root?: string;
}): Promise<ProjectTerminalSupervisorProcess> {
  if (!PROCESS_ID_PATTERN.test(input.id)) throw new Error('终端监督进程任务 ID 无效。');
  const service = await endpoint({ ...input, allowStart: true });
  if (!service) throw new Error('终端监督进程不可用。');
  const initial = await startSupervisorJob(input, service);
  return new RemoteSupervisorProcess({ ...input, initial });
}

class RemoteSupervisorProcess implements ProjectTerminalSupervisorProcess {
  readonly id: number;
  readonly standardOutput = new PassThrough({ highWaterMark: 1024 * 1024 });
  readonly standardError = new PassThrough({ highWaterMark: 1024 * 1024 });
  private readonly stdout = this.standardOutput;
  private readonly stderr = this.standardError;
  private warningsValue: readonly string[] = [];
  private readonly initial: AgentProjectTerminalSupervisorSnapshot;
  private outputOffset = 0;
  private version: number;
  private pumpPromise?: Promise<WaitResult>;
  private disposed = false;
  private terminal = false;
  private readonly input: {
    id: string;
    retainUntilAck: boolean;
    dataDirectory?: string;
    root?: string;
  };

  constructor(input: {
    id: string;
    retainUntilAck: boolean;
    dataDirectory?: string;
    root?: string;
    initial: AgentProjectTerminalSupervisorSnapshot;
  }) {
    this.id = input.initial.processId || 0;
    this.initial = input.initial;
    this.version = input.initial.version;
    this.input = input;
  }

  get warnings() { return this.warningsValue; }

  wait() {
    if (!this.pumpPromise) this.pumpPromise = this.pump();
    return this.pumpPromise;
  }

  kill() {
    void rpc({ action: 'cancel', id: this.input.id }, this.input).catch(() => undefined);
  }

  dispose() {
    this.disposed = true;
    this.stdout.destroy();
    this.stderr.destroy();
    if (this.terminal && !this.input.retainUntilAck) {
      void acknowledgeProjectTerminalSupervisorJob({ id: this.input.id, dataDirectory: this.input.dataDirectory, root: this.input.root });
    }
  }

  private async pump(): Promise<WaitResult> {
    const initialOutput = this.initial.output;
    this.deliver(initialOutput.chunks);
    if (this.initial.error) this.stderr.write(this.initial.error + String.fromCharCode(10));
    this.outputOffset = initialOutput.next;
    this.warningsValue = this.initial.warnings ? ['POLICY_WARNING'] : [];
    let current = this.initial;
    while (!this.disposed && !this.terminal) {
      const response = await rpc({
        action: 'wait',
        id: this.input.id,
        outputOffset: this.outputOffset,
        afterVersion: this.version,
        timeoutMs: 1_000,
      }, this.input);
      const job = requireJob(response);
      if (!job) throw new Error('终端监督进程没有找到正在执行的命令。');
      current = job;
      this.deliver(job.output.chunks);
      this.outputOffset = job.output.next;
      this.version = job.version;
      this.warningsValue = job.warnings ? ['POLICY_WARNING'] : [];
      if (job.state === 'unknown') throw new Error('终端监督进程无法确认命令结束状态。');
      if (['succeeded', 'failed', 'timed_out', 'cancelled'].includes(job.state)) break;
    }
    if (this.disposed && !this.terminal) throw new Error('终端监督进程连接已关闭。');
    this.terminal = true;
    this.stdout.end();
    this.stderr.end();
    const exitCode = current.result?.exitCode ?? 1;
    return { exitCode, timedOut: current.result?.timedOut === true };
  }

  private deliver(chunks: AgentProjectTerminalSupervisorSnapshot['output']['chunks']) {
    for (const chunk of chunks) {
      const stream = chunk.channel === 'stderr' ? this.stderr : this.stdout;
      if (chunk.gapBefore) stream.write('[终端服务输出片段已裁剪]\n');
      if (chunk.text) stream.write(chunk.text);
    }
  }
}
