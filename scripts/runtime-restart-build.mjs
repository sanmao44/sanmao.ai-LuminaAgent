import { spawn } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function runtimeRestartBuildMessage(line) {
  const clean = line.replace(/\u001b\[[0-?]*[ -/]*[@-~]/gu, '').trim();
  if (!clean) return null;
  if (/Creating an optimized production build/i.test(clean)) return '正在编译生产代码…';
  const compiled = clean.match(/Compiled successfully in\s+(.+)$/i);
  if (compiled) return `代码编译完成（${compiled[1]}），正在检查 TypeScript…`;
  if (/Running TypeScript|Linting and checking validity of types/i.test(clean)) return '正在检查 TypeScript 类型…';
  if (/Collecting page data/i.test(clean)) return '正在收集页面数据…';
  const staticPages = clean.match(/Generating static pages(?:\s+using\s+\d+\s+workers)?\s*\((\d+)\s*\/\s*(\d+)\)/i);
  if (staticPages) return '正在生成静态页面（' + staticPages[1] + '/' + staticPages[2] + '）…';
  if (/Generating static pages/i.test(clean)) return '正在生成静态页面…';
  if (/Finalizing page optimization/i.test(clean)) return '正在整理构建产物…';
  if (/Failed to compile|Build failed/i.test(clean)) return 'Next.js 构建失败，正在整理错误信息…';
  return null;
}

function linkCacheTree(sourcePath, targetPath) {
  if (!existsSync(sourcePath)) return 0;
  const sourceStat = lstatSync(sourcePath);
  if (sourceStat.isSymbolicLink()) throw new Error('缓存目录中包含符号链接。');
  if (sourceStat.isDirectory()) {
    mkdirSync(targetPath, { recursive: true });
    let linkedFiles = 0;
    for (const entry of readdirSync(sourcePath, { withFileTypes: true })) {
      linkedFiles += linkCacheTree(path.join(sourcePath, entry.name), path.join(targetPath, entry.name));
    }
    return linkedFiles;
  }
  if (!sourceStat.isFile()) throw new Error('缓存中包含不支持的文件类型。');
  mkdirSync(path.dirname(targetPath), { recursive: true });
  linkSync(sourcePath, targetPath);
  return 1;
}

export function reuseRuntimeRestartBuildCaches(root, sourceDistDirectory, targetDistDirectory) {
  const sourceCache = path.join(root, sourceDistDirectory, 'cache');
  const targetCache = path.join(root, targetDistDirectory, 'cache');
  let linkedFiles = 0;
  try {
    // Keep compiler caches warm without copying large pack files. Runtime
    // fetch/image caches stay private to the old server during this build.
    for (const cacheName of ['webpack', 'swc']) {
      linkedFiles += linkCacheTree(path.join(sourceCache, cacheName), path.join(targetCache, cacheName));
    }
    const typeScriptBuildInfo = path.join(sourceCache, '.tsbuildinfo');
    if (existsSync(typeScriptBuildInfo)) {
      const buildInfoStat = lstatSync(typeScriptBuildInfo);
      if (!buildInfoStat.isFile() || buildInfoStat.isSymbolicLink()) throw new Error('TypeScript 缓存文件无效。');
      mkdirSync(targetCache, { recursive: true });
      copyFileSync(typeScriptBuildInfo, path.join(targetCache, '.tsbuildinfo'));
      linkedFiles += 1;
    }
    return linkedFiles > 0;
  } catch {
    rmSync(targetCache, { recursive: true, force: true });
    return false;
  }
}

function elapsedText(startedAt) {
  const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1_000));
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes} 分 ${seconds % 60} 秒` : `${seconds} 秒`;
}

function readStatus(statusPath) {
  return JSON.parse(readFileSync(statusPath, 'utf8').replace(/^\uFEFF/u, ''));
}

function main() {
  const statusPath = process.env.SANMAO_RESTART_STATUS_PATH || '';
  const operationId = process.env.SANMAO_RESTART_OPERATION_ID || '';
  const logPath = process.env.SANMAO_RESTART_BUILD_LOG_PATH || '';
  const distDirectory = process.env.SANMAO_RESTART_BUILD_DIST_DIR || '';
  const safeOperationId = operationId.replace(/[^0-9A-Za-z_-]/gu, '_');
  if (!statusPath || !logPath || !/^[0-9a-f-]{36}$/iu.test(operationId) || distDirectory !== `.next-runtime-restart-${safeOperationId}`) {
    throw new Error('重启构建参数无效。');
  }
  if (readStatus(statusPath).operationId !== operationId) throw new Error('重启状态已被其他操作替换。');

  mkdirSync(path.dirname(logPath), { recursive: true });
  writeFileSync(logPath, '', 'utf8');
  const buildDirectory = path.join(ROOT, distDirectory);
  rmSync(buildDirectory, { recursive: true, force: true });
  mkdirSync(buildDirectory, { recursive: true });
  const anotherBuildIsActive = existsSync(path.join(ROOT, '.next', 'lock'));
  const cacheReused = !anotherBuildIsActive && reuseRuntimeRestartBuildCaches(ROOT, '.next', distDirectory);
  const startedAt = Date.now();
  let phase = anotherBuildIsActive
    ? '检测到另一个构建正在运行，已隔离编译缓存，正在独立构建…'
    : cacheReused
      ? '已复用上次的编译缓存，正在启动生产构建…'
      : '正在启动 Next.js 生产构建…';
  let pending = '';
  let statusQueue = Promise.resolve();
  const publish = (message) => {
    statusQueue = statusQueue.then(() => {
      const current = readStatus(statusPath);
      if (current.operationId !== operationId) return;
      const payload = { ...current, state: 'building', progressMessage: message, updatedAt: new Date().toISOString() };
      const temporaryPath = `${statusPath}.${operationId}.build.tmp`;
      writeFileSync(temporaryPath, JSON.stringify(payload, null, 2), 'utf8');
      try { renameSync(temporaryPath, statusPath); }
      catch {
        rmSync(statusPath, { force: true });
        renameSync(temporaryPath, statusPath);
      }
    }).catch(() => undefined);
    return statusQueue;
  };

  const buildAppPath = path.join(ROOT, 'scripts', 'build-app.mjs');
  const child = spawn(process.execPath, [buildAppPath], {
    cwd: ROOT,
    env: { ...process.env, SANMAO_QA_DIST_DIR: distDirectory },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const heartbeat = setInterval(() => {
    void publish(`${phase}（已用时 ${elapsedText(startedAt)}）`);
  }, 3_000);
  void publish(phase);

  const consume = (chunk, stream) => {
    const text = String(chunk);
    appendFileSync(logPath, text, 'utf8');
    stream.write(text);
    pending += text;
    const lines = pending.split(/[\r\n]+/u);
    pending = lines.pop() || '';
    for (const line of lines) {
      const message = runtimeRestartBuildMessage(line);
      if (!message) continue;
      phase = message;
      void publish(message);
    }
  };
  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', (chunk) => consume(chunk, process.stdout));
  child.stderr?.on('data', (chunk) => consume(chunk, process.stderr));

  child.once('error', (error) => {
    clearInterval(heartbeat);
    process.stderr.write(`${error.message}\n`);
    void publish('无法启动 Next.js 构建进程。');
    process.exitCode = 1;
  });
  child.once('close', (code) => {
    clearInterval(heartbeat);
    if (pending) {
      const message = runtimeRestartBuildMessage(pending);
      if (message) phase = message;
    }
    void publish(code === 0 ? '生产构建完成，正在切换到启动阶段…' : '生产构建失败，旧服务仍在运行。').finally(() => {
      process.exitCode = code === 0 ? 0 : 1;
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); }
  catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
