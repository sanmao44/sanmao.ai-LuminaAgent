import { spawn } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const COMMAND_TIMEOUT_MS = 15 * 60_000;
const OUTPUT_TAIL_CHARS = 2400;
const REQUIRED_COMMANDS = ['xdotool', 'wmctrl', 'xprop', 'xwininfo', 'xlsclients'] as const;
const PYTHON_GI_PROBE = [
  'import gi',
  "gi.require_version('Atspi', '2.0')",
  "gi.require_version('Gtk', '3.0')",
  "gi.require_version('GdkPixbuf', '2.0')",
  'from gi.repository import Atspi, Gtk, GdkPixbuf',
].join('; ');

export type LinuxDesktopRepairResult = { repaired: boolean; missing: readonly string[] };
export type LinuxDesktopRepairOptions = { signal?: AbortSignal; onLog?: (message: string) => void };

type CommandResult = { stdout: string; stderr: string };
type CommandRunner = (command: string, args: readonly string[], options?: {
  signal?: AbortSignal;
  timeoutMs?: number;
  onOutput?: (chunk: string) => void;
}) => Promise<CommandResult>;
type LinuxDesktopRepairDependencies = {
  platform?: string;
  env?: NodeJS.ProcessEnv;
  uid?: number | null;
  osRelease?: string;
  inspect?: (env: NodeJS.ProcessEnv, run: CommandRunner, signal?: AbortSignal) => Promise<string[]>;
  findExecutable?: (name: string, env: NodeJS.ProcessEnv) => string | null;
  runCommand?: CommandRunner;
};
type LinuxPackagePlan = {
  family: 'debian' | 'fedora' | 'arch';
  manager: 'apt-get' | 'dnf' | 'yum' | 'pacman';
  packages: readonly string[];
  refreshArgs?: readonly string[];
  installArgs: (packages: readonly string[]) => readonly string[];
};

const PACKAGE_PLANS: Record<LinuxPackagePlan['family'], Omit<LinuxPackagePlan, 'manager'>> = {
  debian: {
    family: 'debian',
    packages: ['at-spi2-core', 'gir1.2-atspi-2.0', 'gir1.2-gdkpixbuf-2.0', 'gir1.2-gtk-3.0', 'libxres1', 'python3-gi', 'wmctrl', 'x11-utils', 'xdotool'],
    refreshArgs: ['update'],
    installArgs: (packages) => ['install', '-y', '--no-install-recommends', ...packages],
  },
  fedora: {
    family: 'fedora',
    packages: ['at-spi2-core', 'gdk-pixbuf2', 'gtk3', 'libXres', 'python3-gobject', 'wmctrl', 'xlsclients', 'xprop', 'xwininfo', 'xdotool'],
    installArgs: (packages) => ['install', '-y', '--setopt=install_weak_deps=False', ...packages],
  },
  arch: {
    family: 'arch',
    packages: ['at-spi2-core', 'gdk-pixbuf2', 'gtk3', 'libxres', 'python-gobject', 'wmctrl', 'xorg-xlsclients', 'xorg-xprop', 'xorg-xwininfo', 'xdotool'],
    installArgs: (packages) => ['-S', '--needed', '--noconfirm', ...packages],
  },
};

export function parseOsRelease(contents: string) {
  const values: Record<string, string> = {};
  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/^([A-Z_]+)=(.*)$/);
    if (!match) continue;
    const value = match[2].trim().replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, (_whole, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted ?? '');
    values[match[1]] = value;
  }
  return values;
}

export function linuxDesktopPackagePlan(osRelease: string, availableManagers: readonly string[]): LinuxPackagePlan | null {
  const identity = parseOsRelease(osRelease);
  const id = identity.ID || '';
  const family = ['debian', 'ubuntu', 'linuxmint', 'pop'].includes(id)
    ? 'debian'
    : id === 'fedora'
      ? 'fedora'
      : id === 'arch'
        ? 'arch'
        : null;
  if (!family) return null;
  const manager = family === 'debian'
    ? availableManagers.includes('apt-get') ? 'apt-get' : null
    : family === 'fedora'
      ? availableManagers.includes('dnf') ? 'dnf' : availableManagers.includes('yum') ? 'yum' : null
      : availableManagers.includes('pacman') ? 'pacman' : null;
  if (!manager) return null;
  const plan = PACKAGE_PLANS[family];
  return { ...plan, manager, ...(manager === 'apt-get' ? {} : { refreshArgs: undefined }) };
}

function findExecutableInPath(name: string, env: NodeJS.ProcessEnv) {
  for (const directory of (env.PATH || '').split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(directory, name);
    try { accessSync(candidate, constants.X_OK); return candidate; } catch {}
  }
  return null;
}

function runCommand(command: string, args: readonly string[], options: {
  signal?: AbortSignal; timeoutMs?: number; onOutput?: (chunk: string) => void;
} = {}): Promise<CommandResult> {
  options.signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const collect = (target: 'stdout' | 'stderr', chunk: Buffer | string) => {
      const value = String(chunk);
      if (target === 'stdout') stdout = `${stdout}${value}`.slice(-OUTPUT_TAIL_CHARS);
      else stderr = `${stderr}${value}`.slice(-OUTPUT_TAIL_CHARS);
      options.onOutput?.(value.slice(-1000));
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => collect('stdout', chunk));
    child.stderr.on('data', (chunk: string) => collect('stderr', chunk));
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      if (error) reject(error); else resolve({ stdout, stderr });
    };
    const abort = () => {
      try { child.kill(); } catch {}
      finish(options.signal?.reason instanceof Error ? options.signal.reason : new Error('桌面依赖修复已取消'));
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(new Error(`系统依赖命令超时（${Math.round((options.timeoutMs ?? COMMAND_TIMEOUT_MS) / 60_000)} 分钟）`));
    }, options.timeoutMs ?? COMMAND_TIMEOUT_MS);
    timer.unref?.();
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) abort();
    child.on('error', (error) => finish(new Error(`${path.basename(command)} 启动失败：${error.message}`)));
    child.on('exit', (code, signal) => code === 0
      ? finish()
      : finish(new Error(`${path.basename(command)} 执行失败（${signal || `退出码 ${code ?? 'null'}`}）：${stderr.trim().slice(-900) || stdout.trim().slice(-900) || '没有更多信息'}`)));
  });
}

async function inspectLinuxDependencies(env: NodeJS.ProcessEnv, run: CommandRunner, signal?: AbortSignal) {
  const findExecutable = (name: string) => findExecutableInPath(name, env);
  const missing: string[] = REQUIRED_COMMANDS.filter((command) => !findExecutable(command));
  const python = findExecutable('python3') || findExecutable('python');
  if (!python) missing.push('python3');
  else {
    try {
      await run(python, ['-c', PYTHON_GI_PROBE], { signal, timeoutMs: 8_000 });
    } catch { missing.push('Python GI, AT-SPI2, GTK 3 or GdkPixbuf introspection modules'); }
  }

  const ldconfig = findExecutable('ldconfig');
  let hasXres = false;
  if (ldconfig) {
    try {
      const result = await run(ldconfig, ['-p'], { signal, timeoutMs: 5_000 });
      hasXres = /libXRes\.so(?:\.\d+)?\s/.test(result.stdout);
    } catch {}
  }
  if (!hasXres && ['/lib/libXRes.so.1', '/lib64/libXRes.so.1', '/usr/lib/libXRes.so.1', '/usr/lib64/libXRes.so.1', '/usr/lib/x86_64-linux-gnu/libXRes.so.1'].some(existsSync)) hasXres = true;
  if (!hasXres) missing.push('libXRes');
  return [...missing];
}

async function runAsAdministrator(command: string, args: readonly string[], env: NodeJS.ProcessEnv, uid: number | null | undefined, run: CommandRunner, signal?: AbortSignal, onOutput?: (chunk: string) => void, findExecutable = findExecutableInPath) {
  if (uid === 0) return run(command, args, { signal, onOutput });
  const pkexec = findExecutable('pkexec', env);
  if (pkexec) return run(pkexec, [command, ...args], { signal, onOutput });
  const sudo = findExecutable('sudo', env);
  if (sudo) return run(sudo, ['-n', command, ...args], { signal, onOutput });
  throw new Error('系统依赖需要管理员授权，但没有找到 pkexec 或可用的 sudo。');
}

function readOsRelease() {
  try { return readFileSync('/etc/os-release', 'utf8'); } catch { return ''; }
}

function hasDesktopSessionContext(env: NodeJS.ProcessEnv, uid: number | null | undefined = process.getuid?.()) {
  if (env.DISPLAY || env.XAUTHORITY || env.XDG_RUNTIME_DIR || env.DBUS_SESSION_BUS_ADDRESS) return true;
  return uid !== undefined && uid !== null && existsSync(`/run/user/${uid}`);
}

/** Verify and, when needed, install the pinned HCU Linux desktop prerequisites. */
export async function ensureLinuxDesktopDependencies(options: LinuxDesktopRepairOptions = {}, dependencies: LinuxDesktopRepairDependencies = {}): Promise<LinuxDesktopRepairResult> {
  const platform = dependencies.platform ?? process.platform;
  if (platform !== 'linux') return { repaired: false, missing: [] };
  const env = dependencies.env ?? process.env;
  const uid = dependencies.uid === undefined ? process.getuid?.() : dependencies.uid;
  if (!hasDesktopSessionContext(env, uid)) throw new Error('桌面控制要求 SANMAO.AI 服务运行在已登录用户的 Linux 图形会话中；当前进程没有找到 DISPLAY、D-Bus 或用户会话目录，无法定位本机桌面。');

  const run = dependencies.runCommand ?? runCommand;
  const inspect = dependencies.inspect ?? inspectLinuxDependencies;
  const missing = await inspect(env, run, options.signal);
  if (!missing.length) return { repaired: false, missing: [] };
  options.signal?.throwIfAborted();

  const osRelease = dependencies.osRelease ?? readOsRelease();
  const findExecutable = dependencies.findExecutable ?? findExecutableInPath;
  const availableManagers = ['apt-get', 'dnf', 'yum', 'pacman'].filter((name) => findExecutable(name, env));
  const plan = linuxDesktopPackagePlan(osRelease, availableManagers);
  if (!plan) {
    const ids = parseOsRelease(osRelease);
    throw new Error(`Linux 桌面环境缺少 ${missing.join('、')}；当前发行版（${ids.ID || '未知'}）没有受支持的自动修复方案。`);
  }

  const log = options.onLog ?? (() => undefined);
  log(`[桌面环境] 缺少 ${missing.join('、')}；正在通过 ${plan.manager} 自动补齐固定依赖。\n`);
  const runPrivileged = (command: string, args: readonly string[]) => {
    const executable = findExecutable(command, env);
    if (!executable) throw new Error(`找不到系统包管理器 ${command}。`);
    return runAsAdministrator(executable, args, env, uid, run, options.signal, (chunk) => log(`[系统包管理器] ${chunk}`), findExecutable);
  };
  try {
    if (plan.refreshArgs) await runPrivileged(plan.manager, plan.refreshArgs);
    await runPrivileged(plan.manager, plan.installArgs(plan.packages));
  } catch (error) {
    const message = error instanceof Error ? error.message : '未知错误';
    throw new Error(`Linux 桌面依赖自动安装失败：${message}`);
  }

  const remaining = await inspect(env, run, options.signal);
  if (remaining.length) throw new Error(`系统包管理器已运行，但桌面依赖仍未就绪：${remaining.join('、')}。`);
  log('[桌面环境] Linux 桌面依赖已安装并复查通过。\n');
  return { repaired: true, missing };
}
