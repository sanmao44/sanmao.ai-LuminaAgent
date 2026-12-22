import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';

const INSTALLER_COMMIT = '6e00322e1cb8d4a9f048a35857771ab8a3f4eb00';
export const HOMEBREW_INSTALLER_URL = `https://raw.githubusercontent.com/Homebrew/install/${INSTALLER_COMMIT}/install.sh`;
export const HOMEBREW_INSTALLER_SHA256 = '1a3e980f037257256f665a6dd3a67091d6f760e62459ea73c1bbd2e454c6530b';
const INSTALLER_MAX_BYTES = 128 * 1024;
const INSTALLER_FETCH_TIMEOUT_MS = 30_000;
const INSTALLER_RUN_TIMEOUT_MS = 600_000;
const PROCESS_OUTPUT_TAIL_BYTES = 16 * 1024;

type InstallerFetcher = (url: string, signal: AbortSignal) => Promise<Uint8Array>;
type InstallerRunner = (input: {
  source: Uint8Array;
  platform: NodeJS.Platform;
  signal: AbortSignal;
}) => Promise<void>;
export type HomebrewBootstrap = (input: {
  platform: NodeJS.Platform;
  architecture: NodeJS.Architecture;
  signal: AbortSignal;
}) => Promise<void>;

export function verifyHomebrewInstallerSource(source: Uint8Array, expectedSha256 = HOMEBREW_INSTALLER_SHA256) {
  if (!(source instanceof Uint8Array) || source.byteLength < 1 || source.byteLength > INSTALLER_MAX_BYTES
    || !/^[a-f0-9]{64}$/u.test(expectedSha256)) return false;
  return createHash('sha256').update(source).digest('hex') === expectedSha256;
}

async function fetchOfficialInstaller(url: string, signal: AbortSignal, request: typeof fetch = fetch): Promise<Uint8Array> {
  signal.throwIfAborted();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error('HOMEBREW_BOOTSTRAP_DOWNLOAD_TIMEOUT')), INSTALLER_FETCH_TIMEOUT_MS);
  timeout.unref?.();
  const abort = () => controller.abort(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  try {
    const response = await request(url, {
      method: 'GET',
      redirect: 'error',
      cache: 'no-store',
      headers: { accept: 'text/plain', 'user-agent': 'SANMAO.AI' },
      signal: controller.signal,
    });
    if (!response.ok || response.url !== url) throw new Error('HOMEBREW_BOOTSTRAP_DOWNLOAD_FAILED');
    const contentType = response.headers.get('content-type')?.toLowerCase() || '';
    if (!contentType.startsWith('text/plain') && !contentType.startsWith('application/octet-stream')) {
      throw new Error('HOMEBREW_BOOTSTRAP_DOWNLOAD_FAILED');
    }
    const declaredSize = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredSize) && declaredSize > INSTALLER_MAX_BYTES) throw new Error('HOMEBREW_BOOTSTRAP_SOURCE_TOO_LARGE');
    const reader = response.body?.getReader();
    if (!reader) throw new Error('HOMEBREW_BOOTSTRAP_DOWNLOAD_FAILED');
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        total += part.value.byteLength;
        if (total > INSTALLER_MAX_BYTES) {
          await reader.cancel().catch(() => undefined);
          throw new Error('HOMEBREW_BOOTSTRAP_SOURCE_TOO_LARGE');
        }
        chunks.push(part.value);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks.map(chunk => Buffer.from(chunk)), total);
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (controller.signal.aborted) throw new Error('HOMEBREW_BOOTSTRAP_DOWNLOAD_TIMEOUT');
    throw error instanceof Error && error.message.startsWith('HOMEBREW_BOOTSTRAP_')
      ? error
      : new Error('HOMEBREW_BOOTSTRAP_DOWNLOAD_FAILED');
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}

function installerEnvironment(platform: NodeJS.Platform): NodeJS.ProcessEnv {
  let username = process.env.USER || process.env.LOGNAME || 'sanmao';
  try { username = userInfo().username || username; } catch { /* Keep the bounded fallback. */ }
  const home = homedir();
  return {
    NODE_ENV: 'production',
    HOME: home,
    USER: username,
    LOGNAME: username,
    SHELL: '/bin/bash',
    PATH: [
      '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin',
      platform === 'darwin' ? '/opt/homebrew/bin' : '/home/linuxbrew/.linuxbrew/bin',
    ].join(':'),
    TMPDIR: tmpdir(),
    NONINTERACTIVE: '1',
    HOMEBREW_NO_ANALYTICS: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
  };
}

function terminateProcessGroup(child: ReturnType<typeof spawn>, signal: NodeJS.Signals) {
  if (child.pid === undefined) return;
  try { process.kill(-child.pid, signal); }
  catch { try { child.kill(signal); } catch { /* The process may already have exited. */ } }
}

function runInstallerProcess(scriptPath: string, platform: NodeJS.Platform, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn('/bin/bash', [scriptPath], {
      cwd: homedir(),
      detached: true,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: installerEnvironment(platform),
    });
    let outputTail = '';
    let settled = false;
    let timedOut = false;
    const retainTail = (chunk: Buffer | string) => {
      outputTail = (outputTail + chunk.toString()).slice(-PROCESS_OUTPUT_TAIL_BYTES);
    };
    child.stdout?.on('data', retainTail);
    child.stderr?.on('data', retainTail);
    const stop = () => {
      terminateProcessGroup(child, 'SIGTERM');
      const hardStop = setTimeout(() => terminateProcessGroup(child, 'SIGKILL'), 1_500);
      hardStop.unref?.();
    };
    const timeout = setTimeout(() => {
      timedOut = true;
      stop();
    }, INSTALLER_RUN_TIMEOUT_MS);
    timeout.unref?.();
    const abort = () => stop();
    signal.addEventListener('abort', abort, { once: true });
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve();
    };
    child.once('error', () => finish(new Error('HOMEBREW_BOOTSTRAP_START_FAILED')));
    child.once('close', (code) => {
      if (signal.aborted) return finish(signal.reason instanceof Error ? signal.reason : new Error('HOMEBREW_BOOTSTRAP_CANCELLED'));
      if (timedOut) return finish(new Error('HOMEBREW_BOOTSTRAP_TIMEOUT'));
      if (code === 0) return finish();
      const privilegeRequired = /sudo:\s*(?:a password is required|a terminal is required)|not in the sudoers|must be an administrator|administrator privileges? (?:are|is) required|permission denied|operation not permitted/iu.test(outputTail);
      finish(new Error(privilegeRequired ? 'HOMEBREW_BOOTSTRAP_PRIVILEGE_REQUIRED' : code === null
        ? 'HOMEBREW_BOOTSTRAP_UNCONFIRMED' : 'HOMEBREW_BOOTSTRAP_FAILED'));
    });
    if (signal.aborted) stop();
  });
}

async function runVerifiedInstaller(input: { source: Uint8Array; platform: NodeJS.Platform; signal: AbortSignal }) {
  const tempDirectory = await mkdtemp(join(tmpdir(), 'sanmao-homebrew-'));
  const scriptPath = join(tempDirectory, `install-${randomUUID()}.sh`);
  let created = false;
  try {
    input.signal.throwIfAborted();
    await writeFile(scriptPath, input.source, { flag: 'wx', mode: 0o600 });
    created = true;
    await runInstallerProcess(scriptPath, input.platform, input.signal);
  } finally {
    if (created) await unlink(scriptPath).catch(() => undefined);
    await rmdir(tempDirectory).catch(() => undefined);
  }
}

export async function bootstrapHomebrew(
  input: { platform: NodeJS.Platform; architecture: NodeJS.Architecture; signal: AbortSignal },
  dependencies: { fetchInstaller?: InstallerFetcher; runInstaller?: InstallerRunner; expectedSha256?: string } = {},
) {
  const { platform, architecture, signal } = input;
  if (platform !== 'linux' && platform !== 'darwin') throw new Error('HOMEBREW_BOOTSTRAP_UNSUPPORTED');
  if (platform === 'darwin' && architecture !== 'arm64') throw new Error('HOMEBREW_BOOTSTRAP_UNSUPPORTED');
  signal.throwIfAborted();
  const source = await (dependencies.fetchInstaller || ((url, abort) => fetchOfficialInstaller(url, abort)))(HOMEBREW_INSTALLER_URL, signal);
  if (!verifyHomebrewInstallerSource(source, dependencies.expectedSha256)) throw new Error('HOMEBREW_BOOTSTRAP_INTEGRITY_FAILED');
  await (dependencies.runInstaller || runVerifiedInstaller)({ source, platform, signal });
}
