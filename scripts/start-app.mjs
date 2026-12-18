import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function resolveStartCommand(platform = process.platform, root = ROOT) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  if (platform === 'win32') {
    return {
      command: 'powershell.exe',
      args: [
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', paths.join(root, 'scripts', 'start.ps1'),
        '-FreeRelay',
      ],
    };
  }

  const launcher = platform === 'darwin' ? 'start-macos.sh' : 'start-linux.sh';
  return {
    command: 'sh',
    args: [paths.join(root, 'scripts', launcher)],
  };
}

function run() {
  const { command, args } = resolveStartCommand();
  const child = spawn(command, args, { cwd: ROOT, stdio: 'inherit' });
  child.once('error', (error) => {
    process.stderr.write(`SANMAO.AI 启动器运行失败：${error.message}\n`);
    process.exitCode = 1;
  });
  child.once('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exitCode = code ?? 1;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
