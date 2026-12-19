import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { Writable } from 'node:stream';
import type { MxcPtyProcess } from '@microsoft/mxc-sdk/v1';
import type { AgentTerminalOutputChunk, AgentTerminalSession, AgentTerminalSessionPort, AgentTerminalSessionSnapshot } from '@/packages/contracts/agent-terminal';
import { isAgentTerminalInput, isAgentTerminalSize } from '@/packages/contracts/agent-terminal';
import { resolveLocalDataDir } from '@/lib/data-paths';
import { canonicalProjectTerminalDirectory, projectTerminalEnvironment, projectTerminalPathsOverlap, projectTerminalReadonlyPaths } from './project-terminal-sandbox-policy';

const MAX_ACTIVE_SESSIONS = 32;
const MAX_SESSIONS_PER_OWNER = 4;
const MAX_OUTPUT_BYTES_PER_SESSION = 512 * 1024;
const COMPLETED_SESSION_TTL_MS = 60 * 60_000;
const STOP_WAIT_MS = 8_000;

type MxcSdk = typeof import('@microsoft/mxc-sdk/v1');
type MxcRuntime = Pick<MxcSdk, 'probe' | 'policy' | 'spawnWithPty'>;
type DirectorySelection = { ok: true; directory: string } | { ok: false; reason: string };

type TerminalSessionDependencies = {
  listAuthorizedRoots?: () => readonly string[];
  validateDirectory?: (directory: string, roots: readonly string[]) => DirectorySelection;
  loadRuntime?: () => Promise<MxcRuntime>;
  getEnvironment?: () => NodeJS.ProcessEnv;
  getNodeVersion?: () => string;
  getPlatform?: () => NodeJS.Platform;
  getTempDirectory?: () => string;
};

type LiveTerminalSession = {
  owner: string;
  session: AgentTerminalSession;
  process: MxcPtyProcess;
  input: Writable;
  tempDirectory: string;
  decoder: StringDecoder;
  output: AgentTerminalOutputChunk[];
  outputBytes: number;
  outputTruncated: boolean;
  nextSequence: number;
  error?: string;
  done: Promise<void>;
};

function safeFailureCode(error: unknown): string {
  if (!error || typeof error !== 'object') return 'SANDBOX_START_FAILED';
  const code = 'code' in error ? error.code : undefined;
  return typeof code === 'string' && /^[A-Z0-9_]{2,48}$/u.test(code) ? code : 'SANDBOX_START_FAILED';
}

function isSupportedRuntime(version: string, platform: NodeJS.Platform): boolean {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/u.exec(version);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major === 24) return platform !== 'win32' || minor >= 21;
  if (major === 26) return platform !== 'win32' || minor >= 8;
  return false;
}

function snapshot(record: LiveTerminalSession, after = 0): AgentTerminalSessionSnapshot {
  return {
    session: { ...record.session },
    output: record.output.filter((chunk) => chunk.sequence > after).map((chunk) => ({ ...chunk })),
    nextSequence: record.nextSequence,
    outputTruncated: record.outputTruncated,
    ...(record.error ? { error: record.error } : {}),
  };
}

function appendOutput(record: LiveTerminalSession, data: Buffer | string) {
  const text = record.decoder.write(Buffer.isBuffer(data) ? data : Buffer.from(data));
  if (!text) return;
  for (let offset = 0; offset < text.length;) {
    let end = Math.min(text.length, offset + 16_384);
    const lastCodeUnit = text.charCodeAt(end - 1);
    if (end < text.length && lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) end += 1;
    const piece = text.slice(offset, end);
    const chunk: AgentTerminalOutputChunk = { sequence: record.nextSequence++, data: piece };
    record.output.push(chunk);
    record.outputBytes += Buffer.byteLength(piece, 'utf8');
    offset = end;
    while (record.outputBytes > MAX_OUTPUT_BYTES_PER_SESSION && record.output.length > 1) {
      const removed = record.output.shift();
      if (removed) record.outputBytes -= Buffer.byteLength(removed.data, 'utf8');
      record.outputTruncated = true;
    }
  }
  record.session.updatedAt = Date.now();
}

function terminalCommand(platform: NodeJS.Platform) {
  return platform === 'win32'
    ? 'powershell.exe -NoLogo -NoProfile -NoExit -Command "try { Set-PSReadLineOption -HistorySaveStyle SaveNothing } catch { }"'
    : '/bin/sh -i';
}

export function createProjectTerminalSessionPort(dependencies: TerminalSessionDependencies = {}): AgentTerminalSessionPort {
  const roots = dependencies.listAuthorizedRoots || (() => []);
  const validate = dependencies.validateDirectory || ((directory, authorizedRoots) => {
    const canonical = canonicalProjectTerminalDirectory(directory);
    return canonical && authorizedRoots.some((root) => canonicalProjectTerminalDirectory(root) === canonical)
      ? { ok: true as const, directory: canonical }
      : { ok: false as const, reason: '项目目录未授权或已发生变化。' };
  });
  const loadRuntime = dependencies.loadRuntime || (() => import('@microsoft/mxc-sdk/v1'));
  const getEnvironment = dependencies.getEnvironment || (() => process.env);
  const getNodeVersion = dependencies.getNodeVersion || (() => process.version);
  const getPlatform = dependencies.getPlatform || (() => process.platform);
  const getTempDirectory = dependencies.getTempDirectory || (() => os.tmpdir());
  const sessions = new Map<string, LiveTerminalSession>();

  function prune() {
    const cutoff = Date.now() - COMPLETED_SESSION_TTL_MS;
    for (const [id, record] of sessions) {
      if (record.session.state === 'exited' && record.session.updatedAt < cutoff) {
        sessions.delete(id);
      }
    }
  }

  function owned(owner: string, sessionId: string) {
    const record = sessions.get(sessionId);
    return record?.owner === owner ? record : undefined;
  }

  async function waitForExit(record: LiveTerminalSession, timeoutMs: number) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      record.done,
      new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); }),
    ]);
    if (timer) clearTimeout(timer);
  }

  async function stopRecord(record: LiveTerminalSession) {
    if (record.session.state === 'running' || record.session.state === 'unknown') {
      record.session.state = 'stopping';
      record.session.updatedAt = Date.now();
      try {
        // Ask an idle shell to exit cleanly first. If a foreground command is
        // still running, interrupt it and then close the shell before falling
        // back to a process-tree kill.
        record.input.write('exit\r');
        await waitForExit(record, 500);
        if (record.session.state === 'stopping') {
          record.input.write('\x03');
          await waitForExit(record, 250);
        }
        if (record.session.state === 'stopping') {
          record.input.write('exit\r');
          await waitForExit(record, 1_000);
        }
      } catch { /* A closed or broken input stream falls through to forced stop. */ }
      if (record.session.state === 'stopping') {
        try { record.process.kill(); }
        catch { record.error = '无法向系统沙箱发送停止信号。'; }
        await waitForExit(record, STOP_WAIT_MS);
      }
      if (record.session.state === 'stopping') {
        record.session.state = 'unknown';
        record.session.updatedAt = Date.now();
        record.error = '沙箱没有及时确认进程已停止；请核对本机进程状态。';
      }
    }
    return snapshot(record);
  }

  return {
    async start(input) {
      prune();
      if (!input.owner || !isAgentTerminalSize(input)) throw new Error('终端尺寸无效。');
      const selected = validate(input.directory, roots());
      if (!selected.ok || selected.directory !== input.directory) throw new Error(selected.ok ? '项目目录在启动期间发生变化。' : selected.reason);
      const existing = [...sessions.values()].find((record) => record.owner === input.owner
        && record.session.directory === input.directory
        && (record.session.state === 'running' || record.session.state === 'stopping' || record.session.state === 'unknown'));
      if (existing) {
        if (existing.session.state === 'running') {
          try { existing.process.resize({ rows: input.rows, columns: input.columns }); } catch { /* The next UI resize can retry. */ }
        }
        return snapshot(existing);
      }
      const ownerSessions = [...sessions.values()].filter((record) => record.owner === input.owner
        && (record.session.state === 'running' || record.session.state === 'stopping' || record.session.state === 'unknown'));
      const activeSessions = [...sessions.values()].filter((record) => record.session.state === 'running'
        || record.session.state === 'stopping' || record.session.state === 'unknown');
      if (ownerSessions.length >= MAX_SESSIONS_PER_OWNER || activeSessions.length >= MAX_ACTIVE_SESSIONS) {
        throw new Error('终端会话数量已达上限，请先结束不再使用的终端。');
      }
      const platform = getPlatform();
      if (!isSupportedRuntime(getNodeVersion(), platform)) {
        throw new Error(platform === 'win32'
          ? '本机终端沙箱需要 Node.js 24.21.0+ 或 26.8.0+；命令没有启动。'
          : '本机终端沙箱需要 Node.js 24.x 或 26.x；命令没有启动。');
      }

      let tempDirectory: string | undefined;
      let processHandle: MxcPtyProcess | undefined;
      try {
        tempDirectory = realpathSync.native(mkdtempSync(path.join(getTempDirectory(), 'sanmao-agent-terminal-')));
        const environment = projectTerminalEnvironment(getEnvironment(), tempDirectory);
        environment.TERM = 'xterm-256color';
        environment.PS1 = '$ ';
        if (platform === 'win32') {
          const appData = path.join(tempDirectory, 'AppData', 'Roaming');
          const localAppData = path.join(tempDirectory, 'AppData', 'Local');
          mkdirSync(path.join(appData, 'Microsoft', 'Windows', 'PowerShell', 'PSReadLine'), { recursive: true });
          mkdirSync(localAppData, { recursive: true });
          environment.APPDATA = appData;
          environment.LOCALAPPDATA = localAppData;
        }
        environment.NPM_CONFIG_CACHE = path.join(tempDirectory, 'npm-cache');
        environment.PIP_CACHE_DIR = path.join(tempDirectory, 'pip-cache');
        const writablePaths = [input.directory, tempDirectory];
        const runtime = await loadRuntime();
        const discovered = runtime.policy.filesystem.getAvailableToolsPolicy(environment,
          platform === 'win32' ? { containerType: 'processcontainer' } : undefined);
        const readonlyPaths = projectTerminalReadonlyPaths(discovered.readonlyPaths, writablePaths);
        const request: Parameters<MxcRuntime['spawnWithPty']>[0] = {
          // Windows PTY needs the ProcessContainer executor; other platforms use the native process sandbox.
          containment: { type: platform === 'win32' ? 'processcontainer' : 'process' },
          command: terminalCommand(platform),
          workingDirectory: input.directory,
          environment,
          inheritDefaultEnvironment: false,
          filesystem: { readwritePaths: writablePaths, readonlyPaths },
          network: {
            egress: { default: 'deny', allow: [{ ports: [
              { protocol: 'tcp', port: 443 },
              { protocol: 'tcp', port: 53 },
              { protocol: 'udp', port: 53 },
            ] }] },
            ingress: { default: 'deny', hostLoopback: 'allow' },
          },
          // Windows ConPTY needs Win32k; clipboard and UI input injection remain denied.
        ui: { disable: platform !== 'win32', clipboard: 'none', allowInputInjection: false },
        };
        const preflight = await runtime.probe(request);
        if (!preflight.tier || preflight.error || (preflight.warnings?.length ?? 0) > 0) {
          const reason = preflight.warnings?.length ? 'POLICY_WARNING' : 'SANDBOX_UNAVAILABLE';
          throw Object.assign(new Error(`操作系统沙箱未能验证（${reason}）；终端没有启动，也不会退回普通 Shell。`), { code: reason });
        }
        const rechecked = validate(input.directory, roots());
        if (!rechecked.ok || rechecked.directory !== input.directory) throw new Error('项目授权在终端启动期间发生变化；终端没有启动。');
        processHandle = await runtime.spawnWithPty(request, { size: { rows: input.rows, columns: input.columns } });
        if (processHandle.warnings.length > 0) {
          processHandle.kill();
          await processHandle.wait();
          processHandle.dispose();
          throw Object.assign(new Error('终端启动时系统沙箱报告策略警告；终端已终止。'), { code: 'POLICY_WARNING' });
        }

        const terminalInput = processHandle.input;
        const terminalOutput = processHandle.output;
        const now = Date.now();
        const record: LiveTerminalSession = {
          owner: input.owner,
          session: { id: randomUUID(), directory: input.directory, state: 'running', createdAt: now, updatedAt: now, exitCode: null },
          process: processHandle,
          input: terminalInput,
          tempDirectory,
          decoder: new StringDecoder('utf8'),
          output: [],
          outputBytes: 0,
          outputTruncated: false,
          nextSequence: 1,
          done: Promise.resolve(),
        };
        terminalOutput.on('data', (chunk: Buffer | string) => appendOutput(record, chunk));
        terminalOutput.on('error', () => {
          if (record.session.state === 'running') {
            record.session.state = 'unknown';
            record.session.updatedAt = Date.now();
            record.error = '读取终端输出时系统沙箱返回错误；请手动停止并核对进程状态。';
          }
        });
        record.done = processHandle.wait().then((result) => {
          try { processHandle?.dispose(); } catch { /* The terminal result remains readable. */ }
          try { rmSync(tempDirectory as string, { recursive: true, force: true }); } catch { /* The OS temp area remains outside the project. */ }
          const tail = record.decoder.end();
          if (tail) appendOutput(record, tail);
          record.session.exitCode = result.exitCode;
          if (record.session.state === 'running' || record.session.state === 'stopping') record.session.state = 'exited';
          record.session.updatedAt = Date.now();
        }).catch((error: unknown) => {
          record.session.state = 'unknown';
          record.session.updatedAt = Date.now();
          record.error = `沙箱进程结束状态无法确认（${safeFailureCode(error)}）。`;
        });
        sessions.set(record.session.id, record);
        return snapshot(record);
      } catch (error) {
        if (processHandle) {
          try { processHandle.kill(); } catch { /* The sandbox remains the only execution boundary. */ }
          try { processHandle.dispose(); } catch { /* Preserve the original launch failure. */ }
        }
        if (tempDirectory) {
          try { rmSync(tempDirectory, { recursive: true, force: true }); } catch { /* Outside the selected project. */ }
        }
        if (error instanceof Error && (error.message.startsWith('项目') || error.message.startsWith('本机')
          || error.message.startsWith('操作系统') || error.message.startsWith('终端') || error.message.startsWith('沙箱'))) throw error;
        throw new Error(`安全沙箱终端启动失败（${safeFailureCode(error)}）；没有退回普通 Shell。`);
      }
    },
    read(input) {
      prune();
      const record = owned(input.owner, input.sessionId);
      return record ? snapshot(record, input.after) : null;
    },
    write(input) {
      const record = owned(input.owner, input.sessionId);
      if (!record || record.session.state !== 'running' || !isAgentTerminalInput(input.data)) return false;
      try { record.input.write(input.data); return true; }
      catch { return false; }
    },
    resize(input) {
      const record = owned(input.owner, input.sessionId);
      if (!record || record.session.state !== 'running' || !isAgentTerminalSize(input)) return false;
      try { record.process.resize({ rows: input.rows, columns: input.columns }); return true; }
      catch { return false; }
    },
    async stop(input) {
      const record = owned(input.owner, input.sessionId);
      return record ? stopRecord(record) : null;
    },
  };
}
