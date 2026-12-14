import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { resolveLocalDataDir } from '@/lib/data-paths';
import { browserExecutable } from './browser-executable';

const BROWSER_SETUP_TIMEOUT_MS = 10 * 60_000;

function stopProcessTree(child: ChildProcess) {
  if (!child.pid) return Promise.resolve();
  if (process.platform !== 'win32') {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* The process already exited. */ }
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    try {
      const killer = spawn(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.once('error', () => resolve());
      killer.once('close', () => resolve());
    } catch { resolve(); }
  });
}

/** Prepare HyperFrames' pinned Chromium in SANMAO's per-user runtime directory. */
export async function ensureHyperframesBrowser(options: {
  signal?: AbortSignal;
  onProgress?: () => void;
} = {}) {
  const existing = browserExecutable();
  if (existing) return existing;
  options.signal?.throwIfAborted();

  const cli = path.join(process.cwd(), 'node_modules', 'hyperframes', 'bin', 'hyperframes.mjs');
  const cacheDirectory = path.join(resolveLocalDataDir(), 'tools', 'hyperframes-cache');
  const child = spawn(process.execPath, [cli, 'browser', 'ensure'], {
    cwd: process.cwd(),
    env: { ...process.env, HYPERFRAMES_CACHE_DIR: cacheDirectory },
    detached: process.platform !== 'win32',
    shell: false,
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'ignore'],
  });

  return await new Promise<string>((resolve, reject) => {
    let finished = false;
    let failure: Error | undefined;
    const finish = (error?: Error, code?: number | null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearInterval(progressTimer);
      options.signal?.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else if (code !== 0) reject(new Error('渲染浏览器没有完成自动准备。'));
      else {
        const executable = browserExecutable();
        if (executable) resolve(executable);
        else reject(new Error('渲染浏览器下载完成后未能通过启动检查。'));
      }
    };
    const onAbort = () => {
      failure = options.signal?.reason instanceof Error ? options.signal.reason : new Error('浏览器准备已取消。');
      void stopProcessTree(child).finally(() => finish(failure));
    };
    const timer = setTimeout(() => {
      failure = new Error('渲染浏览器自动准备超时。');
      void stopProcessTree(child).finally(() => finish(failure));
    }, BROWSER_SETUP_TIMEOUT_MS);
    const progressTimer = setInterval(() => options.onProgress?.(), 15_000);
    child.once('error', () => finish(new Error('无法启动渲染浏览器自动安装程序。')));
    child.once('close', (code) => finish(failure, code));
    options.signal?.addEventListener('abort', onAbort, { once: true });
    if (options.signal?.aborted) onAbort();
  });
}
