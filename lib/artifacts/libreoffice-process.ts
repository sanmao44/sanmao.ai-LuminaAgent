import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

export type LibreOfficeProcessRunner = (
  executable: string,
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; signal: AbortSignal },
) => Promise<{ exitCode: number | null; stdout: string; hasStderr: boolean; timedOut: boolean; startFailed: boolean }>;

function terminate(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const killChild = () => { try { child.kill('SIGKILL'); } catch { /* Already exited. */ } };
  if (process.platform === 'win32') {
    // soffice.com starts a separate soffice.bin process. Stop this invocation's tree.
    const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    try {
      const killer = spawn(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, shell: false, stdio: 'ignore' });
      killer.once('error', killChild);
      killer.once('exit', (code) => { if (code !== 0) killChild(); });
    } catch {
      killChild();
    }
    return;
  }
  try { process.kill(-child.pid, 'SIGKILL'); } catch { killChild(); }
}

export const runLibreOfficeProcess: LibreOfficeProcessRunner = (executable, args, options) => {
  const { cwd, env, timeoutMs, signal } = options;
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd, env, shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let hasStderr = false;
    let timedOut = false;
    let startFailed = false;
    let grace: NodeJS.Timeout | undefined;
    let finished = false;

    const finish = (exitCode: number | null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(grace);
      signal.removeEventListener('abort', onAbort);
      if (signal.aborted) reject(signal.reason);
      else resolve({ exitCode, stdout, hasStderr, timedOut, startFailed });
    };
    const stop = () => {
      if (finished || grace) return;
      grace = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        child.unref();
        finish(null);
      }, 3_000);
      terminate(child);
    };
    const onAbort = () => stop();
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (stdout.length < 4_096) stdout += chunk.slice(0, 4_096 - stdout.length);
    });
    child.stderr.on('data', () => { hasStderr = true; });
    child.once('error', () => { startFailed = true; });
    child.once('close', finish);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
};
