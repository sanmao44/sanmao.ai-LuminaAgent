import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { resolve as resolveTsModule } from './project-terminal-ts-loader.mjs';
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
registerHooks({ resolve: resolveTsModule });
const dataDirectory = path.resolve(process.argv[2] || '');
if (!process.argv[2] || !path.isAbsolute(dataDirectory)) process.exit(2);

const dataKey = process.platform === 'win32' ? dataDirectory.toLowerCase() : dataDirectory;
const suffix = createHash('sha256').update(dataKey).digest('hex').slice(0, 24);
const address = process.platform === 'win32'
  ? `\\\\.\\pipe\\sanmao-terminal-${suffix}`
  : path.join(os.tmpdir(), `sanmao-terminal-${suffix}.sock`);
const tokenPath = path.join(dataDirectory, 'project-terminal-supervisor.token');
const pidPath = path.join(dataDirectory, 'project-terminal-supervisor.pid');

mkdirSync(dataDirectory, { recursive: true });
let tokenMetadata;
try { tokenMetadata = lstatSync(tokenPath); } catch { process.exit(3); }
if (!tokenMetadata.isFile() || tokenMetadata.isSymbolicLink() || tokenMetadata.size > 256
  || (typeof process.getuid === 'function' && tokenMetadata.uid !== process.getuid())
  || (process.platform !== 'win32' && (tokenMetadata.mode & 0o077) !== 0)) process.exit(3);
const token = readFileSync(tokenPath, 'utf8').trim();
if (!/^[a-f0-9]{64}$/u.test(token)) process.exit(3);

try {
  const [
    { createProjectTerminalSupervisorServer },
    runtime,
    { ensurePythonToolchain },
    { ensureBunToolchain },
    { ensureGoToolchain },
    { ensureDotnetToolchain },
    { ensureJavaToolchain },
    { ensureRustToolchain },
  ] = await Promise.all([
    import('../lib/agent/project-terminal-supervisor.ts'),
    import('@microsoft/mxc-sdk/v1'),
    import('../lib/agent/python-toolchain-runtime.ts'),
    import('../lib/agent/bun-toolchain-runtime.ts'),
    import('../lib/agent/go-toolchain-runtime.ts'),
    import('../lib/agent/dotnet-toolchain-runtime.ts'),
    import('../lib/agent/java-toolchain-runtime.ts'),
    import('../lib/agent/rust-toolchain-runtime.ts'),
  ]);
  const service = createProjectTerminalSupervisorServer({
    address,
    token,
    runtime,
    prepareToolchain: async (setup, options) => {
      const report = (progress) => options.onProgress({
        stage: progress.stage,
        version: progress.version || progress.channel,
        ...(progress.downloadedBytes !== undefined ? { downloadedBytes: progress.downloadedBytes } : {}),
        ...(progress.totalBytes !== undefined ? { totalBytes: progress.totalBytes } : {}),
      });
      if (setup.kind === 'python') {
        const result = await ensurePythonToolchain({
          signal: options.signal,
          dataDir: dataDirectory,
          ...(setup.requestedMinor ? { requestedMinor: setup.requestedMinor } : {}),
          onProgress: report,
        });
        return { rootDirectory: result.rootDirectory };
      }
      if (setup.kind === 'bun') {
        const result = await ensureBunToolchain({
          signal: options.signal,
          dataDir: dataDirectory,
          ...(setup.version ? { requestedVersion: setup.version } : {}),
          onProgress: report,
        });
        return { rootDirectory: result.rootDirectory };
      }
      if (setup.kind === 'go') {
        const result = await ensureGoToolchain({ signal: options.signal, dataDir: dataDirectory, onProgress: report });
        return { rootDirectory: result.rootDirectory };
      }
      if (setup.kind === 'dotnet') {
        const result = await ensureDotnetToolchain({
          signal: options.signal,
          dataDir: dataDirectory,
          ...(setup.sdkVersion ? { sdkVersion: setup.sdkVersion } : {}),
          onProgress: report,
        });
        return { rootDirectory: result.rootDirectory };
      }
      if (setup.kind === 'java') {
        const result = await ensureJavaToolchain({
          signal: options.signal,
          dataDir: dataDirectory,
          ...(setup.featureVersion ? { requestedFeatureVersion: setup.featureVersion } : {}),
          onProgress: report,
        });
        return { rootDirectory: result.rootDirectory };
      }
      const result = await ensureRustToolchain({
        signal: options.signal,
        dataDir: dataDirectory,
        channel: setup.channel,
        components: setup.components,
        targets: setup.targets,
        onProgress: report,
      });
      return { rootDirectory: result.rootDirectory };
    },
  });
  await service.listening;
  const pidDescriptor = openSync(pidPath, 'wx', 0o600);
  try { writeFileSync(pidDescriptor, JSON.stringify({ pid: process.pid, address, startedAt: Date.now() }), 'utf8'); }
  finally { closeSync(pidDescriptor); }
  service.server.once('close', () => {
    try {
      const current = JSON.parse(readFileSync(pidPath, 'utf8'));
      if (current.pid === process.pid) rmSync(pidPath, { force: true });
    } catch { /* A replacement supervisor owns the marker. */ }
    if (process.platform !== 'win32') rmSync(address, { force: true });
  });
} catch (error) {
  if (error && typeof error === 'object' && 'code' in error && error.code === 'EADDRINUSE') process.exit(0);
  process.exit(1);
}
