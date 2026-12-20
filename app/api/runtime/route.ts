import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { RuntimeRestartStatus } from '@/packages/contracts/runtime-service';
import { adminCookieForPassword, clearAdminCookie, isLoopbackRequest, isTrustedAppRequest, networkMode, verifyAdminPassword } from '@/lib/auth';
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

async function spawnRuntimeHelper(script: string, operationId: string, token: string, port: number, targetMode?: 'local' | 'lan', lanPassword = ''): Promise<ChildProcess> {
  const root = process.cwd();
  const scriptPath = path.join(root, 'scripts', process.platform === 'win32' ? `${script}.ps1` : `${script}.sh`);
  if (process.platform === 'win32') {
    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-Port', String(port), '-OperationId', operationId, '-OperationToken', token];
    if (targetMode) args.push('-TargetMode', targetMode);
    const env = targetMode
      ? { ...process.env, SANMAO_ADMIN_PASSWORD: targetMode === 'lan' ? lanPassword : '' }
      : process.env;
    const child = spawn('powershell.exe', args, { cwd: root, detached: true, stdio: 'ignore', windowsHide: true, env });
    await waitForSpawn(child);
    child.unref();
    return child;
  }
  const child = spawn('sh', [scriptPath, String(port), operationId, token], { cwd: root, detached: true, stdio: 'ignore' });
  await waitForSpawn(child);
  child.unref();
  return child;
}

async function waitForRuntimeHelperClaim(child: ChildProcess, token: string, operationId: string) {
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
    if (hasRuntimeHelperClaim({ operationId, token, processId: process.pid, lock, status })) return true;
    // The helper replaces the lock atomically and updates status immediately
    // after claiming it. A missing lock read can be a short Windows rename gap;
    // keep polling while the child is alive instead of treating it as lost.
    if (lock && lock.token !== token) return false;
    if (child.exitCode !== null || child.signalCode !== null) return false;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

export async function GET(request: Request) {
  const port = requestPort(request);
  const status = await getRuntimeStatus();
  const lanUrls = status.networkMode === 'lan' ? getLanAccessAddresses().map((address) => `http://${address}:${port}/canvas`) : [];
  const canSwitchNetworkMode = process.platform === 'win32' && isLoopbackRequest(request);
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
    if (!isLoopbackRequest(request)) return Response.json({ error: '请在运行 SANMAO.AI 的电脑上切换网络模式。' }, { status: 403, headers: noStoreHeaders });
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
  await writeRestartStatus({ operationId, state: 'starting', ...(targetMode ? { targetMode } : {}), version: runtimeStatus.version, startedAt, updatedAt: startedAt, progressPercent: 0, progressMessage: '已创建启动任务，正在等待启动进程接手。', activeRequests: drain.activeRequests });
  try {
    const helper = await spawnRuntimeHelper(switchingNetworkMode ? 'switch-network-mode' : 'restart', operationId, token, requestPort(request), targetMode, lanPassword);
    if (!(await waitForRuntimeHelperClaim(helper, token, operationId))) throw new Error('启动进程未能接管任务，请重新尝试。');
    const headers = new Headers(noStoreHeaders);
    if (switchingToLan) headers.append('Set-Cookie', adminCookieForPassword(request, lanPassword));
    if (switchingToLocal) headers.append('Set-Cookie', clearAdminCookie(request));
    return Response.json({ started: true, operationId, activeRequests: drain.activeRequests }, { status: 202, headers });
  } catch (error) {
    await cancelRuntimeDrain(operationId);
    await removeOwnedRuntimeOperationLock(token);
    await writeRestartStatus({ operationId, state: 'failed', ...(targetMode ? { targetMode } : {}), startedAt, updatedAt: new Date().toISOString(), progressPercent: 100, progressMessage: '启动失败，可以重新尝试。', error: error instanceof Error ? error.message : '重启程序启动失败' });
    return Response.json({ error: switchingToLan ? '开启局域网模式失败，请查看启动日志' : switchingToLocal ? '切换本机模式失败，请查看启动日志' : '重启程序启动失败，请查看启动日志' }, { status: 500, headers: noStoreHeaders });
  }
}
