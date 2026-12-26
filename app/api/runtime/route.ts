import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { RuntimeRestartStatus } from '@/packages/contracts/runtime-service';
import { adminCookieForPassword, clearAdminCookie, isAuthorizedHostRequest, isTrustedAppRequest, networkMode, verifyAdminPassword } from '@/lib/auth';
import {
  acquireRuntimeOperationLock,
  beginRuntimeDrain,
  cancelRuntimeDrain,
  hasRuntimeHelperClaim,
  operationLockMatches,
  removeOwnedRuntimeOperationLock,
} from '@/lib/runtime-operation';
import { getActiveUpdateProgress } from '@/lib/local-update';
import { getRuntimeStatus, recoverStaleRuntimeRestart, runtimeOperationLockPath, runtimeRestartStatusPath } from '@/lib/runtime-service';
import { normalizeRuntimeOperationPort } from '@/lib/runtime-port';
import { getLanAccessAddresses } from '@/lib/network-access';

export const runtime = 'nodejs';

const noStoreHeaders = { 'Cache-Control': 'no-store' };
const MAX_RUNTIME_HELPER_OUTPUT = 8_000;

type RuntimeHelperHandle = {
  child: ChildProcess;
  stdout: string;
  stderr: string;
  launcherExitsAfterSpawn: boolean;
};

function appendRuntimeHelperOutput(current: string, chunk: unknown) {
  const next = current + String(chunk);
  return next.length > MAX_RUNTIME_HELPER_OUTPUT ? next.slice(-MAX_RUNTIME_HELPER_OUTPUT) : next;
}

function captureRuntimeHelperOutput(child: ChildProcess) {
  const output = { stdout: '', stderr: '' };
  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: unknown) => { output.stdout = appendRuntimeHelperOutput(output.stdout, chunk); });
  child.stderr?.on('data', (chunk: unknown) => { output.stderr = appendRuntimeHelperOutput(output.stderr, chunk); });
  return output;
}

function sameLocalOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    const source = new URL(origin);
    // Next 生成的 request.url 用的是监听地址（局域网模式下是 0.0.0.0、本地模式是 127.0.0.1），
    // 和浏览器实际访问的 localhost 对不上，会让页面里所有操作都被判定为跨站。改用 Host 头。
    const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '').trim();
    if (host) {
      const forwardedProto = (request.headers.get('x-forwarded-proto') || '').trim();
      if (forwardedProto && source.protocol !== `${forwardedProto}:`) return false;
      return source.host === host;
    }
    const target = new URL(request.url);
    return source.protocol === target.protocol && source.host === target.host;
  } catch {
    return false;
  }
}

function requestPort(request: Request) {
  try {
    const port = Number(new URL(request.url).port);
    return normalizeRuntimeOperationPort(port);
  } catch {
    return normalizeRuntimeOperationPort(0);
  }
}

function waitForSpawn(child: ChildProcess) {
  return new Promise<void>((resolve, reject) => {
    const onSpawn = () => { cleanup(); resolve(); };
    const onError = (error: Error) => { cleanup(); reject(error); };
    const cleanup = () => {
      child.off('spawn', onSpawn);
      child.off('error', onError);
    };
    child.once('spawn', onSpawn);
    child.once('error', onError);
  });
}

async function writeRestartStatus(status: RuntimeRestartStatus & { version?: string }) {
  const file = runtimeRestartStatusPath();
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${String(status.operationId || randomUUID())}.tmp`;
  await open(temporary, 'w').then(async (handle) => {
    try { await handle.writeFile(JSON.stringify(status, null, 2)); } finally { await handle.close(); }
  });
  await rm(file, { force: true });
  await rename(temporary, file);
}

async function spawnRuntimeHelper(script: string, operationId: string, token: string, port: number, targetMode?: 'local' | 'lan', lanPassword = ''): Promise<RuntimeHelperHandle> {
  const root = process.cwd();
  const scriptPath = path.join(root, 'scripts', process.platform === 'win32' ? `${script}.ps1` : `${script}.sh`);
  if (process.platform === 'win32') {
    const launcherPath = path.join(root, 'scripts', 'runtime-helper-launcher.ps1');
    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', launcherPath, '-Helper', script, '-Port', String(port), '-OperationId', operationId, '-OperationToken', token];
    if (targetMode) args.push('-TargetMode', targetMode);
    const env = targetMode
      ? { ...process.env, SANMAO_ADMIN_PASSWORD: targetMode === 'lan' ? lanPassword : '' }
      : process.env;
    const child = spawn('powershell.exe', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env });
    const output = captureRuntimeHelperOutput(child);
    await waitForSpawn(child);
    child.unref();
    return { child, ...output, launcherExitsAfterSpawn: true };
  }
  const child = spawn('sh', [scriptPath, String(port), operationId, token], { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const output = captureRuntimeHelperOutput(child);
  await waitForSpawn(child);
  child.unref();
  return { child, ...output, launcherExitsAfterSpawn: false };
}

async function waitForRuntimeHelperClaim(helper: RuntimeHelperHandle, token: string, operationId: string) {
  const { child } = helper;
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const [lock, status] = await Promise.all([
      readFile(runtimeOperationLockPath(), 'utf8')
        .then((content) => JSON.parse(content.replace(/^\uFEFF/, '')) as { token?: string; operationId?: string; pid?: number })
        .catch(() => null),
      readFile(runtimeRestartStatusPath(), 'utf8')
        .then((content) => JSON.parse(content.replace(/^\uFEFF/, '')) as RuntimeRestartStatus)
        .catch(() => null),
    ]);
    if (hasRuntimeHelperClaim({ operationId, token, processId: process.pid, lock, status })) return { claimed: true };
    // The helper replaces the lock atomically and updates status immediately
    // after claiming it. A missing lock read can be a short Windows rename gap;
    // keep polling while the child is alive instead of treating it as lost.
    if (lock && lock.token !== token) return { claimed: false, reason: '重启任务锁已被其他操作替换。' };
    if (child.exitCode !== null && !(helper.launcherExitsAfterSpawn && child.exitCode === 0)) return { claimed: false, reason: `启动辅助进程提前退出（退出码 ${child.exitCode}）。` };
    if (child.signalCode !== null) return { claimed: false, reason: `启动辅助进程被信号 ${child.signalCode} 终止。` };
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return { claimed: false, reason: '启动辅助进程在 10 秒内没有接管任务。' };
}

function runtimeHelperFailureMessage(helper: RuntimeHelperHandle, token: string, lanPassword: string, reason: string) {
  const rawDetails = helper.stderr.trim() || helper.stdout.trim();
  const details = rawDetails
    .replaceAll(token, '[REDACTED]')
    .replaceAll(lanPassword, lanPassword ? '[REDACTED]' : '')
    .trim()
    .slice(-2_000);
  return details ? `${reason} ${details}` : reason;
}

export async function GET(request: Request) {
  const port = requestPort(request);
  const status = await getRuntimeStatus();
  const lanUrls = status.networkMode === 'lan' ? getLanAccessAddresses().map((address) => `http://${address}:${port}/canvas`) : [];
  const canSwitchNetworkMode = process.platform === 'win32' && isAuthorizedHostRequest(request);
  return Response.json({ ...status, port, lanUrls, canSwitchNetworkMode }, { headers: noStoreHeaders });
}

export async function POST(request: Request) {
  if (!isTrustedAppRequest(request) || !sameLocalOrigin(request)) {
    return Response.json({ error: '重启请求未通过本地安全校验' }, { status: 403, headers: noStoreHeaders });
  }

  const parsedBody = await request.json().catch(() => ({}));
  const body = parsedBody && typeof parsedBody === 'object' ? parsedBody as { action?: unknown; force?: unknown; lanPassword?: unknown } : {};
  const switchingToLocal = body.action === 'switch-local';
  const switchingToLan = body.action === 'switch-lan';
  const switchingNetworkMode = switchingToLocal || switchingToLan;
  const targetMode = switchingToLan ? 'lan' : switchingToLocal ? 'local' : undefined;
  if (body.action !== 'restart' && !switchingNetworkMode) return Response.json({ error: '不支持的服务操作' }, { status: 400, headers: noStoreHeaders });

  if (switchingNetworkMode) {
    if (!isAuthorizedHostRequest(request)) return Response.json({ error: '请在主机本机或已登录的局域网页面切换网络模式。' }, { status: 403, headers: noStoreHeaders });
    if (networkMode() === targetMode) return Response.json({ error: targetMode === 'lan' ? '当前已经是局域网模式' : '当前已经是本地模式' }, { status: 409, headers: noStoreHeaders });
    if (process.platform !== 'win32') return Response.json({ error: '应用内切换网络模式目前支持 Windows 版' }, { status: 409, headers: noStoreHeaders });
  } else if (networkMode() !== 'local') {
    return Response.json({ error: '请先切回本机模式再重启服务' }, { status: 409, headers: noStoreHeaders });
  }

  const lanPassword = typeof body.lanPassword === 'string' ? body.lanPassword.trim() : '';
  if (switchingToLan && (lanPassword.length < 8 || lanPassword.length > 256)) {
    return Response.json({ error: '局域网管理员密码至少 8 位，最多 256 位。' }, { status: 400, headers: noStoreHeaders });
  }
  if (switchingToLan && process.env.SANMAO_ADMIN_PASSWORD?.trim() && !verifyAdminPassword(lanPassword)) {
    return Response.json({ error: '管理员密码不正确。' }, { status: 401, headers: noStoreHeaders });
  }

  await recoverStaleRuntimeRestart();
  const operationId = randomUUID();
  const operation = await acquireRuntimeOperationLock('restart', operationId);
  if (!operation) {
    return Response.json({ error: '已有更新或重启任务正在进行，请稍候' }, { status: 409, headers: noStoreHeaders });
  }
  const { token } = operation;

  const drain = await beginRuntimeDrain(operationId);
  if (!drain) {
    await removeOwnedRuntimeOperationLock(token);
    return Response.json({ error: '已有重启任务正在进行，请稍候' }, { status: 409, headers: noStoreHeaders });
  }
  if (drain.activeRequests > 0 && body.force !== true) {
    await cancelRuntimeDrain(operationId);
    await removeOwnedRuntimeOperationLock(token);
    return Response.json({ error: `当前还有 ${drain.activeRequests} 个任务正在执行`, activeRequests: drain.activeRequests, requiresConfirmation: true }, { status: 409, headers: noStoreHeaders });
  }
  if (getActiveUpdateProgress()) {
    await cancelRuntimeDrain(operationId);
    await removeOwnedRuntimeOperationLock(token);
    return Response.json({ error: '更新任务正在进行，请更新完成后再重启' }, { status: 409, headers: noStoreHeaders });
  }
  const runtimeStatus = await getRuntimeStatus();
  if (!switchingNetworkMode && runtimeStatus.dependenciesChanged) {
    await cancelRuntimeDrain(operationId);
    await removeOwnedRuntimeOperationLock(token);
    return Response.json({ error: '检测到依赖文件发生变化，请使用正式更新流程，以便安全处理依赖', requiresFormalUpdate: true }, { status: 409, headers: noStoreHeaders });
  }
  if (!(await operationLockMatches(token))) {
    await cancelRuntimeDrain(operationId);
    await removeOwnedRuntimeOperationLock(token);
    return Response.json({ error: '重启任务锁定失败，请稍候重试' }, { status: 409, headers: noStoreHeaders });
  }

  const startedAt = new Date().toISOString();
  await writeRestartStatus({ operationId, state: switchingNetworkMode ? 'starting' : 'building', ...(targetMode ? { targetMode } : {}), version: runtimeStatus.version, startedAt, updatedAt: startedAt, progressPercent: 0, progressMessage: switchingNetworkMode ? '已创建切换任务，正在等待启动进程接手。' : '正在准备构建新版本，当前服务仍可使用。', activeRequests: drain.activeRequests });
  try {
    const helper = await spawnRuntimeHelper(switchingNetworkMode ? 'switch-network-mode' : 'restart', operationId, token, requestPort(request), targetMode, lanPassword);
    const handoff = await waitForRuntimeHelperClaim(helper, token, operationId);
    if (!handoff.claimed) throw new Error(runtimeHelperFailureMessage(helper, token, lanPassword, handoff.reason || '启动进程未能接管任务。'));
    const headers = new Headers(noStoreHeaders);
    if (switchingToLan) headers.append('Set-Cookie', adminCookieForPassword(request, lanPassword));
    if (switchingToLocal) headers.append('Set-Cookie', clearAdminCookie(request));
    return Response.json({ started: true, operationId, activeRequests: drain.activeRequests }, { status: 202, headers });
  } catch (error) {
    await cancelRuntimeDrain(operationId);
    await removeOwnedRuntimeOperationLock(token);
    await writeRestartStatus({ operationId, state: 'failed', ...(targetMode ? { targetMode } : {}), startedAt, updatedAt: new Date().toISOString(), progressPercent: 100, progressMessage: '启动失败，可以重新尝试。', error: error instanceof Error ? error.message : '重启程序启动失败' });
    const operationLabel = switchingToLan ? '开启局域网模式失败' : switchingToLocal ? '切换本机模式失败' : '重启程序启动失败';
    const reason = error instanceof Error ? error.message : '启动失败，请查看启动日志。';
    return Response.json({ error: `${operationLabel}：${reason}` }, { status: 500, headers: noStoreHeaders });
  }
}
