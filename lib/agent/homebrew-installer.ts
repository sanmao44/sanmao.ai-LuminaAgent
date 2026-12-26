import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const installerUrl = 'https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh';
const maxInstallerBytes = 1024 * 1024;

async function readInstaller(response: Response) {
  if (!response.ok || !response.body) throw new Error('BREW_INSTALL_DOWNLOAD_FAILED');
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxInstallerBytes) throw new Error('BREW_INSTALLER_INVALID');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxInstallerBytes) {
        await reader.cancel();
        throw new Error('BREW_INSTALLER_INVALID');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let script: string;
  try { script = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new Error('BREW_INSTALLER_INVALID'); }
  if (size < 1024 || !/^#!\/bin\/bash(?:\r?\n)/u.test(script)) throw new Error('BREW_INSTALLER_INVALID');
  return script;
}

function runInstaller(scriptPath: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('/bin/bash', [scriptPath], {
      shell: false,
      timeout: 10 * 60_000,
      signal,
      maxBuffer: 1024 * 1024,
      encoding: 'utf8',
      env: { ...process.env, NONINTERACTIVE: '1', HOMEBREW_NO_ANALYTICS: '1', HOMEBREW_NO_AUTO_UPDATE: '1' },
    }, (error, stdout, stderr) => {
      if (signal.aborted) return reject(signal.reason);
      if (!error) return resolve();
      if (error.killed || typeof error.code !== 'number') return reject(new Error('BREW_INSTALL_UNCONFIRMED'));
      const output = stdout + '\n' + stderr;
      if (/password is required|a terminal is required|not in the sudoers|not allowed to execute|must not run as root/iu.test(output)) {
        return reject(new Error('BREW_PRIVILEGE_REQUIRED'));
      }
      reject(new Error('BREW_INSTALL_FAILED'));
    });
  });
}

export async function installHomebrew(platform: NodeJS.Platform, signal: AbortSignal) {
  signal.throwIfAborted();
  if (platform !== 'darwin' || process.platform !== 'darwin') throw new Error('BREW_UNAVAILABLE');
  let response: Response;
  try {
    response = await fetch(installerUrl, { signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]), redirect: 'error', cache: 'no-store' });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error('BREW_INSTALL_DOWNLOAD_FAILED');
  }
  const script = await readInstaller(response);
  const directory = await mkdtemp(join(tmpdir(), 'sanmao-homebrew-install-'));
  try {
    const scriptPath = join(directory, 'install.sh');
    await writeFile(scriptPath, script, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    signal.throwIfAborted();
    await runInstaller(scriptPath, signal);
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 2 });
  }
}
