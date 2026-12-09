import { spawn } from 'node:child_process';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { AgentCommandStep, AgentCommandStepListener } from '@/packages/contracts/local-command';

const OUTPUT_LIMIT = 64 * 1024;
// Windows taskkill /T can take several seconds under process pressure.
const STOP_GRACE_MS = 15_000;

type ProcessOptions = {
  directory: string;
  executable: string;
  args: readonly string[];
  display?: { executable: string; args: readonly string[] };
  env?: NodeJS.ProcessEnv;
  timeoutMs: number;
  signal?: AbortSignal;
  onProgress?: AgentCommandStepListener;
  id: string;
  label: string;
};

type ProcessResult = AgentCommandStep & { started: boolean; processError?: string };

function capture() {
  const chunks: Buffer[] = [];
  let bytes = 0;
  let truncated = false;
  return {
    append(chunk: Buffer) {
      const accepted = chunk.subarray(0, Math.max(0, OUTPUT_LIMIT - bytes));
      if (accepted.length) chunks.push(accepted);
      bytes += accepted.length;
      truncated ||= accepted.length < chunk.length;
    },
    read(completeLines = false) {
      const buffer = Buffer.concat(chunks, bytes);
      const text = truncated || completeLines ? new StringDecoder('utf8').write(buffer) : buffer.toString('utf8');
      return { text: completeLines ? text.slice(0, text.lastIndexOf('\n') + 1) : text, truncated };
    },
  };
}

/** Package manager shims, Chromium and FFmpeg can outlive the direct child. */
function stopTree(pid: number, exited: boolean): Promise<boolean> {
  if (process.platform !== 'win32') {
    try { process.kill(-pid, 'SIGKILL'); return Promise.resolve(true); }
    catch (error) { return Promise.resolve((error as NodeJS.ErrnoException).code === 'ESRCH'); }
  }
  if (exited) return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
      const killer = spawn(taskkill, ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.once('error', () => resolve(false));
      killer.once('close', (code) => resolve(code === 0));
    } catch { resolve(false); }
  });
}

export function runLocalCommand(options: ProcessOptions): Promise<ProcessResult> {
  const createdAt = performance.now();
  const base: AgentCommandStep = {
    id: options.id, label: options.label, directory: options.directory,
    executable: options.display?.executable || options.executable, args: options.display?.args || options.args,
    state: 'running', exitCode: null, durationMs: 0, stdout: '', stderr: '', outputTruncated: false,
  };
  if (options.signal?.aborted) return Promise.resolve({ ...base, state: 'cancelled', started: false });
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(options.executable, options.args, {
        cwd: options.directory, env: options.env, shell: false, windowsHide: true,
        detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolve({ ...base, state: 'failed', started: false, processError: (error as NodeJS.ErrnoException).code || 'PROCESS_START_FAILED' });
      return;
    }
    const stdout = capture();
    const stderr = capture();
    let started = false;
    let finished = false;
    let closed = false;
    let exitCode: number | null = null;
    let stopped: 'cancelled' | 'timed_out' | undefined;
    let cleanup: boolean | undefined;
    let processError: string | undefined;
    let grace: ReturnType<typeof setTimeout> | undefined;
    let progressTimer: ReturnType<typeof setTimeout> | undefined;
    let previousOutput = '';
    const publishOutput = () => {
      progressTimer = undefined;
      if (!started || stopped || finished || !options.onProgress) return;
      const out = stdout.read(true);
      const err = stderr.read(true);
      const signature = out.text + '\0' + err.text + out.truncated + err.truncated;
      if (signature === previousOutput || (!out.text && !err.text)) return;
      previousOutput = signature;
      options.onProgress({
        ...base, durationMs: Math.round(performance.now() - createdAt),
        stdout: out.text, stderr: err.text, outputTruncated: out.truncated || err.truncated,
      });
    };
    const scheduleOutput = () => {
      if (options.onProgress && !progressTimer) progressTimer = setTimeout(publishOutput, 250);
    };
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(grace);
      clearTimeout(progressTimer);
      options.signal?.removeEventListener('abort', abort);
      const out = stdout.read();
      const err = stderr.read();
      const state = stopped ? cleanup === true && closed ? stopped : 'unknown'
        : exitCode === 0 && !processError ? 'succeeded' : 'failed';
      resolve({
        ...base, started, state, exitCode: stopped ? null : exitCode,
        durationMs: Math.round(performance.now() - createdAt),
        stdout: out.text, stderr: err.text, outputTruncated: out.truncated || err.truncated,
        ...(processError ? { processError } : {}),
        ...(state === 'unknown' ? { error: '无法确认所有子进程均已退出，请核对后再运行。' } : {}),
      });
    };
    const stop = (kind: 'cancelled' | 'timed_out') => {
      if (stopped || finished) return;
      stopped = kind;
      grace = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        child.unref();
        finish();
      }, STOP_GRACE_MS);
      const pid = child.pid;
      void (pid ? stopTree(pid, child.exitCode !== null || child.signalCode !== null) : Promise.resolve(true))
        .then((confirmed) => {
          cleanup = confirmed;
          if (finished) return;
          if (!confirmed) {
            try { child.kill('SIGKILL'); } catch { /* Completion remains unconfirmed. */ }
          }
          if (closed) finish();
        });
    };
    const abort = () => stop('cancelled');
    const timer = setTimeout(() => stop('timed_out'), options.timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => { stdout.append(chunk); scheduleOutput(); });
    child.stderr.on('data', (chunk: Buffer) => { stderr.append(chunk); scheduleOutput(); });
    child.once('spawn', () => { started = true; options.onProgress?.(base); });
    child.once('error', (error: NodeJS.ErrnoException) => { processError = error.code || 'PROCESS_START_FAILED'; });
    child.once('close', (code) => {
      closed = true;
      exitCode = code;
      if (!stopped || cleanup !== undefined) finish();
    });
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) abort();
  });
}
