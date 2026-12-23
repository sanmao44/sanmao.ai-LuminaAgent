import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * The stable Tabbit launcher is deliberately resolved outside the app bundle.
 * Tabbit owns the Playwright runtime; SANMAO only transports a bounded program
 * to that runtime and never starts a second browser or a Playwright extension.
 */
export function resolveTabbitCli(options: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv } = {}) {
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const candidate = platform === 'win32'
    ? path.win32.join(env.LOCALAPPDATA || path.win32.join(env.USERPROFILE || '', 'AppData', 'Local'), 'Tabbit', 'LocalAgent', 'bin', 'tabbit-cli.exe')
    : path.join(env.HOME || '', '.local', 'bin', 'tabbit-cli');
  return existsSync(candidate) ? candidate : null;
}

export function isTabbitCliAvailable(options: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv } = {}) {
  return Boolean(resolveTabbitCli(options));
}

type TabbitAction = 'diagnose' | 'claim' | 'resume' | 'nodejs' | 'receipt' | 'finish';

export type TabbitBrowserArgs = {
  action?: unknown;
  task?: unknown;
  requestId?: unknown;
  code?: unknown;
  readOnly?: unknown;
  timeoutMs?: unknown;
  group?: unknown;
  tabId?: unknown;
  tabIds?: unknown;
  groupId?: unknown;
  waitMs?: unknown;
  discard?: unknown;
};

export type TabbitCliResult = {
  ok: boolean;
  action: TabbitAction;
  status?: string;
  response?: unknown;
  error?: string;
  exitCode?: number | null;
};

export type TabbitCliInvocation = {
  action: TabbitAction;
  args: string[];
  stdin?: string;
  timeoutMs: number;
};

const ACTIONS = new Set<TabbitAction>(['diagnose', 'claim', 'resume', 'nodejs', 'receipt', 'finish']);
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MAX_CODE_CHARS = 240_000;
const MAX_OUTPUT_CHARS = 120_000;
const DEFAULT_NODEJS_TIMEOUT_MS = 20_000;
const MAX_NODEJS_TIMEOUT_MS = 600_000;
const DEFAULT_COMMAND_TIMEOUT_MS = 60_000;
const CLI_INITIAL_RECEIPT_WAIT_MAX_MS = 200_000;
const CLI_PROCESS_GRACE_MS = 30_000;

function optionalTaskName(value: unknown) {
  const result = String(value ?? '').trim();
  if (result && (result.length > 96 || /[\u0000-\u001f\u007f]/u.test(result))) {
    throw new Error('task 格式无效');
  }
  return result;
}

function integer(value: unknown, label: string, min: number, max: number, fallback: number) {
  if (value === undefined || value === null || value === '') return fallback;
  const result = Number(value);
  if (!Number.isInteger(result) || result < min || result > max) throw new Error(`${label} 超出允许范围`);
  return result;
}

function boundedValue(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[Tabbit 结果嵌套过深]';
  if (typeof value === 'string') return value.length > MAX_OUTPUT_CHARS ? `${value.slice(0, MAX_OUTPUT_CHARS)}\n[结果已截断]` : value;
  if (Array.isArray(value)) return value.slice(0, 200).map((item) => boundedValue(item, depth + 1));
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value).slice(0, 120)) output[key] = boundedValue(item, depth + 1);
    return output;
  }
  return value;
}

export function buildTabbitCliInvocation(input: TabbitBrowserArgs): TabbitCliInvocation {
  const action = String(input.action || '').trim() as TabbitAction;
  if (!ACTIONS.has(action)) throw new Error('Tabbit action 无效；只支持 diagnose、claim、resume、nodejs、receipt、finish');
  const task = optionalTaskName(input.task);
  const requestId = String(input.requestId ?? '').trim();
  if (requestId && !REQUEST_ID.test(requestId)) throw new Error('requestId 格式无效');
  const args: string[] = [action];
  if (task) args.push('--task', task);
  let stdin: string | undefined;
  const commandTimeoutMs = DEFAULT_COMMAND_TIMEOUT_MS;

  if (action === 'diagnose') return { action, args, timeoutMs: commandTimeoutMs };
  if (action === 'claim') {
    if (!task) throw new Error('claim 需要 task');
    const ids = Array.isArray(input.tabIds) ? input.tabIds : input.tabId === undefined ? [] : [input.tabId];
    const groupId = input.groupId === undefined || input.groupId === null || input.groupId === ''
      ? undefined
      : integer(input.groupId, 'groupId', 1, Number.MAX_SAFE_INTEGER, 0);
    if (ids.length + (groupId === undefined ? 0 : 1) < 1 || ids.length + (groupId === undefined ? 0 : 1) > 20) {
      throw new Error('claim 需要 1-20 个 tabId 或 groupId');
    }
    for (const id of ids) args.push('--claim', `tab:${integer(id, 'tabId', 1, 0x7fffffff, 0)}`);
    if (groupId !== undefined) args.push('--claim', `group:${groupId}`);
    return { action, args, timeoutMs: commandTimeoutMs };
  }
  if (action === 'resume') {
    if (!task) throw new Error('resume 需要 task');
    return { action, args, timeoutMs: commandTimeoutMs };
  }
  if (action === 'nodejs') {
    if (!task) throw new Error('nodejs 需要 task');
    const code = String(input.code ?? '');
    if (!code.trim() || code.length > MAX_CODE_CHARS) throw new Error('nodejs code 为空或过长');
    if (requestId) args.push('--request-id', requestId);
    if (input.group === true) args.push('--group');
    const ids = Array.isArray(input.tabIds) ? input.tabIds : input.tabId === undefined ? [] : [input.tabId];
    const groupId = input.groupId === undefined || input.groupId === null || input.groupId === ''
      ? undefined
      : integer(input.groupId, 'groupId', 1, Number.MAX_SAFE_INTEGER, 0);
    if (ids.length + (groupId === undefined ? 0 : 1) > 20) throw new Error('nodejs 最多可 claim 20 个 tabId 或 groupId');
    for (const id of ids) args.push('--claim', `tab:${integer(id, 'tabId', 1, 0x7fffffff, 0)}`);
    if (groupId !== undefined) args.push('--claim', `group:${groupId}`);
    // readOnly is SANMAO-side approval/audit metadata. Tabbit's CLI does not
    // accept a --read-only option, so keep it out of the process arguments.
    const timeoutMs = integer(input.timeoutMs, 'timeoutMs', 1, MAX_NODEJS_TIMEOUT_MS, DEFAULT_NODEJS_TIMEOUT_MS);
    args.push('--timeout-ms', String(timeoutMs));
    stdin = code;
    return {
      action, args, stdin,
      timeoutMs: Math.min(timeoutMs + 20_000, CLI_INITIAL_RECEIPT_WAIT_MAX_MS) + CLI_PROCESS_GRACE_MS,
    };
  }
  if (action === 'receipt') {
    if (!task || !requestId) throw new Error('receipt 需要 task 和 requestId');
    args.push('--request-id', requestId);
    const waitMs = integer(input.waitMs, 'waitMs', 0, CLI_INITIAL_RECEIPT_WAIT_MAX_MS, 0);
    if (waitMs > 0) args.push('--wait-ms', String(waitMs));
    return { action, args, timeoutMs: waitMs + CLI_PROCESS_GRACE_MS };
  }
  if (!task) throw new Error('finish 需要 task');
  if (input.discard === true) args.push('--discard');
  return { action, args, timeoutMs: commandTimeoutMs };
}

function parseResponse(stdout: string) {
  const text = stdout.trim();
  if (!text) return null;
  try { return boundedValue(JSON.parse(text)); } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try { return boundedValue(JSON.parse(text.slice(start, end + 1))); } catch {}
    }
    return text.length > MAX_OUTPUT_CHARS ? `${text.slice(0, MAX_OUTPUT_CHARS)}\n[输出已截断]` : text;
  }
}

function runProcess(file: string, args: string[], stdin: string | undefined, timeoutMs: number, signal?: AbortSignal) {
  return new Promise<{ stdout: string; stderr: string; code: number | null }>((resolve, reject) => {
    const child = spawn(file, args, { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      callback();
    };
    const abort = () => {
      try { child.kill(); } catch {}
      finish(() => reject(signal?.reason || new Error('Tabbit 操作已取消')));
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(() => reject(new Error(`Tabbit 操作超时（${timeoutMs}ms）`)));
    }, timeoutMs);
    timer.unref?.();
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => { stdout = (stdout + chunk).slice(-MAX_OUTPUT_CHARS * 2); });
    child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-8_000); });
    child.once('error', (error) => finish(() => reject(error)));
    child.once('close', (code) => finish(() => resolve({ stdout, stderr, code })));
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) return abort();
    if (stdin !== undefined) child.stdin.end(Buffer.from(stdin, 'utf8'));
    else child.stdin.end();
  });
}

export async function runTabbitBrowserAction(input: TabbitBrowserArgs, options: { signal?: AbortSignal } = {}): Promise<TabbitCliResult> {
  const prepared = buildTabbitCliInvocation(input);
  const file = resolveTabbitCli();
  if (!file) return { ok: false, action: prepared.action, error: '未找到 Tabbit 原生 CLI，已保留 Playwright 兼容回退' };
  const result = await runProcess(file, prepared.args, prepared.stdin, prepared.timeoutMs, options.signal);
  const response = parseResponse(result.stdout);
  const responseStatus = response && typeof response === 'object' && !Array.isArray(response)
    ? String((response as Record<string, unknown>).status || '')
    : '';
  const pending = ['queued', 'running'].includes(responseStatus);
  const failed = ['failed', 'interrupted', 'cancelled'].includes(responseStatus);
  const ok = !failed && (result.code === 0 || pending);
  return {
    ok,
    action: prepared.action,
    ...(responseStatus ? { status: responseStatus } : {}),
    ...(response !== null ? { response } : {}),
    ...(ok ? {} : { error: String((response && typeof response === 'object' && !Array.isArray(response) && (response as Record<string, unknown>).error) || result.stderr || `Tabbit CLI 退出码 ${result.code ?? 'null'}`).slice(0, 2_000) }),
    exitCode: result.code,
  };
}
