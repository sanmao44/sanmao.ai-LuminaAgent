import { randomUUID, createHash } from 'node:crypto';
import { appendFileSync, lstatSync, mkdirSync, opendirSync, readFileSync, realpathSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import type { AgentCommandStep } from '@/packages/contracts/local-command';
import type { AgentProjectTerminalPort, AgentProjectTerminalResult } from '@/packages/contracts/project-terminal';
import type {
  AgentProjectWorktreeAction,
  AgentProjectWorktreeDiffResult,
  AgentProjectWorktreeListResult,
  AgentProjectWorktreeManagementPort,
  AgentProjectWorktreePort,
  AgentProjectWorktreeResult,
} from '@/packages/contracts/project-worktree';

const WORKTREE_RELATIVE_ROOT = path.join('.sanmao-agent', 'worktrees');
const WORKTREE_IGNORE_ENTRY = `/${WORKTREE_RELATIVE_ROOT.replaceAll('\\', '/')}/`;
const OUTPUT_LIMIT_CHARS = 8_000;

type WorktreeExecutionInput = Parameters<AgentProjectWorktreePort['execute']>[0];
type WorktreeContext = {
  action: AgentProjectWorktreeAction;
  branch: string;
  worktreeKey: string;
  worktreePath: string;
};

function errorCode(error: unknown) {
  return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
}

function pathInside(parent: string, candidate: string) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function normalizedPath(value: string, platform: NodeJS.Platform) {
  const resolved = path.resolve(value).replace(/[\\/]+$/u, '');
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function quoteShell(value: string, platform: NodeJS.Platform) {
  return platform === 'win32'
    ? `'${value.replaceAll("'", "''")}'`
    : `'${value.replaceAll("'", "'\\''")}'`;
}

function shortened(value: string, maximum = OUTPUT_LIMIT_CHARS) {
  const text = value.trim();
  return text.length > maximum ? `${text.slice(0, maximum)}\n…已截断` : text;
}

function runSucceeded(result: AgentProjectTerminalResult) {
  return result.exitCode === 0 && !result.error && !result.timedOut && !result.cancelled;
}

function ensureSafeDirectory(root: string, relative: string) {
  let current = root;
  for (const segment of relative.split(/[\\/]+/u).filter(Boolean)) {
    const candidate = path.join(current, segment);
    try {
      const metadata = lstatSync(candidate);
      if (!metadata.isDirectory() || metadata.isSymbolicLink()) return false;
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') return false;
      try { mkdirSync(candidate); }
      catch (mkdirError) {
        if (errorCode(mkdirError) !== 'EEXIST') return false;
      }
      try {
        const metadata = lstatSync(candidate);
        if (!metadata.isDirectory() || metadata.isSymbolicLink()) return false;
      } catch { return false; }
    }
    let canonical: string;
    try { canonical = realpathSync.native(candidate); }
    catch { return false; }
    if (!pathInside(root, canonical)) return false;
    current = candidate;
  }
  return true;
}

function existingWorktreePathIsSafe(root: string, relative: string) {
  let current = root;
  for (const segment of relative.split(/[\\/]+/u).filter(Boolean)) {
    const candidate = path.join(current, segment);
    try {
      const metadata = lstatSync(candidate);
      if (!metadata.isDirectory() || metadata.isSymbolicLink()) return false;
      if (!pathInside(root, realpathSync.native(candidate))) return false;
    } catch (error) {
      return errorCode(error) === 'ENOENT';
    }
    current = candidate;
  }
  return true;
}

function ensureGitMetadataDirectory(root: string) {
  try {
    const gitDirectory = lstatSync(path.join(/*turbopackIgnore: true*/ root, '.git'));
    const infoDirectory = lstatSync(path.join(/*turbopackIgnore: true*/ root, '.git', 'info'));
    return gitDirectory.isDirectory() && !gitDirectory.isSymbolicLink()
      && infoDirectory.isDirectory() && !infoDirectory.isSymbolicLink();
  } catch { return false; }
}

function ensureWorktreeIgnored(root: string): boolean {
  const excludePath = path.join(root, '.git', 'info', 'exclude');
  try {
    const metadata = lstatSync(excludePath);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > 1_048_576) return false;
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') return false;
    try {
      appendFileSync(excludePath, `${WORKTREE_IGNORE_ENTRY}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      return true;
    } catch (createError) { return errorCode(createError) === 'EEXIST' ? ensureWorktreeIgnored(root) : false; }
  }
  let current: string;
  try { current = readFileSync(excludePath, 'utf8'); }
  catch { return false; }
  if (current.split(/\r?\n/u).some((line) => line.trim() === WORKTREE_IGNORE_ENTRY)) return true;
  const newline = current.includes('\r\n') ? '\r\n' : '\n';
  try { appendFileSync(excludePath, `${current && !current.endsWith('\n') ? newline : ''}${WORKTREE_IGNORE_ENTRY}${newline}`, 'utf8'); }
  catch { return false; }
  return true;
}

function terminalFailure(action: AgentProjectWorktreeAction, result: AgentProjectTerminalResult): AgentProjectWorktreeResult {
  const reason = result.cancelled ? 'Git 操作已取消；worktree 会保留供恢复。'
    : result.timedOut ? 'Git 操作超时；worktree 状态未确认，请重试 inspect。'
      : result.exitCode === null ? '沙箱没有返回 Git 退出状态；worktree 状态未确认，请重试 inspect。'
        : 'Git 操作失败；隔离区会保留供检查和恢复。';
  return {
    ok: false,
    action,
    errorCode: result.cancelled ? 'PROJECT_WORKTREE_CANCELLED'
      : result.timedOut ? 'PROJECT_WORKTREE_TIMEOUT'
        : result.exitCode === null ? 'PROJECT_WORKTREE_UNCONFIRMED' : 'PROJECT_WORKTREE_GIT_FAILED',
    ...(result.exitCode !== null ? { exitCode: result.exitCode } : {}),
    message: reason,
  };
}

function worktreeResult(context: WorktreeContext, message: string, extra: Partial<AgentProjectWorktreeResult> = {}): AgentProjectWorktreeResult {
  return {
    ok: true,
    action: context.action,
    message,
    worktreeKey: context.worktreeKey,
    worktreePath: context.worktreePath,
    branch: context.branch,
    ...extra,
  };
}

function managementFailure(errorCode: string, message: string): AgentProjectWorktreeListResult {
  return { ok: false, worktrees: [], truncated: false, errorCode, message };
}

function managementDiffFailure(worktreeKey: string, errorCode: string, message: string): AgentProjectWorktreeDiffResult {
  return { ok: false, worktreeKey, changedCount: 0, untrackedCount: 0, diff: '', truncated: false, errorCode, message };
}

export function createProjectWorktreeManagementPort(input: {
  terminal: AgentProjectTerminalPort;
  platform?: NodeJS.Platform;
}): AgentProjectWorktreeManagementPort {
  const platform = input.platform || process.platform;
  return {
    async list(request): Promise<AgentProjectWorktreeListResult> {
      const selected = input.terminal.validateDirectory(request.directory, input.terminal.listAuthorizedRoots());
      if (!selected.ok || selected.directory !== request.directory) {
        return managementFailure('PROJECT_PATH_REJECTED', '当前项目目录没有有效授权；隔离 worktree 列表未读取。');
      }
      const directory = selected.directory;
      const run = (command: string) => input.terminal.run({ command, directory }, { signal: request.signal });
      const gitRoot = await run('git rev-parse --show-toplevel');
      if (!runSucceeded(gitRoot)) return managementFailure('PROJECT_WORKTREE_GIT_FAILED', '无法确认当前项目的 Git 根目录；隔离 worktree 列表未读取。');
      if (normalizedPath(gitRoot.stdout.trim(), platform) !== normalizedPath(directory, platform)) {
        return managementFailure('PROJECT_WORKTREE_ROOT_MISMATCH', '选中的项目目录不是 Git 仓库根目录；隔离 worktree 列表未读取。');
      }
      if (!ensureGitMetadataDirectory(directory)) {
        return managementFailure('PROJECT_WORKTREE_GIT_LAYOUT_UNSUPPORTED', '当前 Git 元数据不是受支持的主工作树目录；隔离 worktree 列表未读取。');
      }

      const worktreeRoot = path.resolve(directory, WORKTREE_RELATIVE_ROOT);
      let rootMetadata: ReturnType<typeof lstatSync>;
      try { rootMetadata = lstatSync(worktreeRoot); }
      catch (error) {
        if (errorCode(error) === 'ENOENT') return { ok: true, worktrees: [], truncated: false };
        return managementFailure('PROJECT_WORKTREE_PATH_UNSAFE', '隔离目录无法安全读取；列表未返回。');
      }
      if (!rootMetadata.isDirectory() || rootMetadata.isSymbolicLink()) {
        return managementFailure('PROJECT_WORKTREE_PATH_UNSAFE', '隔离目录包含符号链接或不是普通目录；列表未返回。');
      }
      let canonicalRoot: string;
      try { canonicalRoot = realpathSync.native(worktreeRoot); }
      catch { return managementFailure('PROJECT_WORKTREE_PATH_UNSAFE', '隔离目录无法解析到安全路径；列表未返回。'); }
      if (!pathInside(directory, canonicalRoot)) {
        return managementFailure('PROJECT_WORKTREE_PATH_UNSAFE', '隔离目录解析到授权项目之外；列表未返回。');
      }

      const limit = 50;
      const scanLimit = 5_000;
      const candidates: Array<{ name: string; key: string }> = [];
      let scanned = 0;
      let exhausted = false;
      try {
        const handle = opendirSync(worktreeRoot);
        try {
          while (scanned < scanLimit && candidates.length <= limit) {
            const entry = handle.readSync();
            if (!entry) { exhausted = true; break; }
            scanned += 1;
            const match = /^run-([a-f\d]{24})$/iu.exec(entry.name);
            if (match && entry.isDirectory() && !entry.isSymbolicLink()) candidates.push({ name: entry.name, key: match[1]!.toLowerCase() });
          }
        } finally { handle.closeSync(); }
      } catch { return managementFailure('PROJECT_WORKTREE_LIST_FAILED', '无法读取隔离 worktree 目录；项目文件未修改。'); }
      candidates.sort((left, right) => left.key.localeCompare(right.key));
      const worktrees: AgentProjectWorktreeListResult['worktrees'] = [];
      for (const candidate of candidates.slice(0, limit)) {
        const worktreePath = path.join(WORKTREE_RELATIVE_ROOT, candidate.name);
        const absoluteWorktree = path.resolve(directory, worktreePath);
        if (!existingWorktreePathIsSafe(directory, worktreePath)) {
          return managementFailure('PROJECT_WORKTREE_PATH_UNSAFE', '某个隔离目录包含符号链接或越出项目根目录；列表未返回。');
        }
        let canonicalWorktree: string;
        try { canonicalWorktree = realpathSync.native(absoluteWorktree); }
        catch { continue; }
        if (!pathInside(canonicalRoot, canonicalWorktree)) {
          return managementFailure('PROJECT_WORKTREE_PATH_UNSAFE', '某个隔离目录解析到受管区域之外；列表未返回。');
        }
        const quotedWorktree = quoteShell(worktreePath, platform);
        const gitAtWorktree = (command: string) => `git -C ${quotedWorktree} ${command}`;
        const root = await run(gitAtWorktree('rev-parse --show-toplevel'));
        const branch = await run(gitAtWorktree('branch --show-current'));
        const expectedBranch = `sanmao/agent-run-${candidate.key}`;
        if (!runSucceeded(root) || !runSucceeded(branch)
          || normalizedPath(root.stdout.trim(), platform) !== normalizedPath(absoluteWorktree, platform)
          || branch.stdout.trim() !== expectedBranch) continue;
        const status = await run(gitAtWorktree('status --porcelain=v1 --untracked-files=all --ignored=matching'));
        const changes = status.stdout.split(/\r?\n/u).filter(Boolean).length;
        worktrees.push({
          key: candidate.key,
          worktreePath,
          branch: expectedBranch,
          clean: runSucceeded(status) && !status.outputTruncated && changes === 0,
          changedCount: status.outputTruncated ? Math.max(1, changes) : changes,
        });
      }
      return { ok: true, worktrees: worktrees.slice(0, limit), truncated: candidates.length > limit || (!exhausted && scanned >= scanLimit) };
    },

    async readDiff(request): Promise<AgentProjectWorktreeDiffResult> {
      const key = request.worktreeKey.trim().toLowerCase();
      if (!/^[a-f\d]{24}$/u.test(key)) {
        return managementDiffFailure('', 'INVALID_WORKTREE_KEY', 'worktree 标识无效；没有读取项目差异。');
      }
      const selected = input.terminal.validateDirectory(request.directory, input.terminal.listAuthorizedRoots());
      if (!selected.ok || selected.directory !== request.directory) {
        return managementDiffFailure(key, 'PROJECT_PATH_REJECTED', '当前项目目录没有有效授权；项目差异未读取。');
      }
      const directory = selected.directory;
      const run = (command: string) => input.terminal.run({ command, directory }, { signal: request.signal });
      const gitRoot = await run('git rev-parse --show-toplevel');
      if (!runSucceeded(gitRoot) || normalizedPath(gitRoot.stdout.trim(), platform) !== normalizedPath(directory, platform)) {
        return managementDiffFailure(key, 'PROJECT_WORKTREE_ROOT_MISMATCH', '选中的项目目录不是可核验的 Git 根目录；项目差异未读取。');
      }
      if (!ensureGitMetadataDirectory(directory)) {
        return managementDiffFailure(key, 'PROJECT_WORKTREE_GIT_LAYOUT_UNSUPPORTED', '当前 Git 元数据不是受支持的主工作树目录；项目差异未读取。');
      }

      const worktreePath = path.join(WORKTREE_RELATIVE_ROOT, 'run-' + key);
      const absoluteWorktree = path.resolve(directory, worktreePath);
      const worktreeRoot = path.resolve(directory, WORKTREE_RELATIVE_ROOT);
      if (!existingWorktreePathIsSafe(directory, worktreePath)) {
        return managementDiffFailure(key, 'PROJECT_WORKTREE_PATH_UNSAFE', '隔离目录包含符号链接或越出项目根目录；项目差异未读取。');
      }
      try {
        const rootMetadata = lstatSync(worktreeRoot);
        const worktreeMetadata = lstatSync(absoluteWorktree);
        const canonicalRoot = realpathSync.native(worktreeRoot);
        const canonicalWorktree = realpathSync.native(absoluteWorktree);
        if (!rootMetadata.isDirectory() || rootMetadata.isSymbolicLink()
          || !worktreeMetadata.isDirectory() || worktreeMetadata.isSymbolicLink()
          || !pathInside(directory, canonicalRoot) || !pathInside(canonicalRoot, canonicalWorktree)) {
          return managementDiffFailure(key, 'PROJECT_WORKTREE_PATH_UNSAFE', '隔离目录无法安全核验；项目差异未读取。');
        }
      } catch {
        return managementDiffFailure(key, 'PROJECT_WORKTREE_NOT_FOUND', '没有找到这个可核验的 Agent worktree。');
      }

      const quotedWorktree = quoteShell(worktreePath, platform);
      const gitAtWorktree = (command: string) => 'git -C ' + quotedWorktree + ' ' + command;
      const root = await run(gitAtWorktree('rev-parse --show-toplevel'));
      const branch = await run(gitAtWorktree('branch --show-current'));
      if (!runSucceeded(root) || !runSucceeded(branch)
        || normalizedPath(root.stdout.trim(), platform) !== normalizedPath(absoluteWorktree, platform)
        || branch.stdout.trim() !== 'sanmao/agent-run-' + key) {
        return managementDiffFailure(key, 'PROJECT_WORKTREE_OWNER_MISMATCH', '隔离目录归属无法确认；项目差异未读取。');
      }

      const status = await run(gitAtWorktree('status --porcelain=v1 --untracked-files=all --ignored=matching'));
      const diff = await run(gitAtWorktree('diff --no-ext-diff --no-color --no-renames --no-textconv --unified=3 HEAD'));
      const untracked = await run(gitAtWorktree('ls-files --others --exclude-standard -z'));
      if (!runSucceeded(status) || !runSucceeded(diff) || !runSucceeded(untracked)) {
        return managementDiffFailure(key, 'PROJECT_WORKTREE_GIT_FAILED', '读取隔离 worktree 差异失败；没有修改项目文件。');
      }
      const changedCount = status.stdout.split(/\r?\n/u).filter(Boolean).length;
      const untrackedCount = untracked.stdout.split('\0').filter(Boolean).length;
      return {
        ok: true,
        worktreeKey: key,
        changedCount: status.outputTruncated ? Math.max(1, changedCount) : changedCount,
        untrackedCount,
        diff: shortened(diff.stdout, 24_000),
        truncated: status.outputTruncated || diff.outputTruncated || untracked.outputTruncated || diff.stdout.length > 24_000,
      };
    },
  };
}

export function createProjectWorktreePort(input: {
  terminal: AgentProjectTerminalPort;
  platform?: NodeJS.Platform;
}): AgentProjectWorktreePort {
  const platform = input.platform || process.platform;

  return {
    async execute(request: WorktreeExecutionInput): Promise<AgentProjectWorktreeResult> {
      const selected = input.terminal.validateDirectory(request.directory, input.terminal.listAuthorizedRoots());
      if (!selected.ok || selected.directory !== request.directory) {
        return { ok: false, action: request.action, errorCode: 'PROJECT_PATH_REJECTED', message: '当前项目目录没有有效授权；Git 操作未启动。' };
      }
      if (!request.runId.trim()) {
        return { ok: false, action: request.action, errorCode: 'PROJECT_WORKTREE_RUN_REQUIRED', message: 'worktree 需要稳定的 AgentRun 标识；Git 操作未启动。' };
      }
      const directory = selected.directory;
      const currentKey = createHash('sha256').update(request.runId).digest('hex').slice(0, 24);
      const key = request.worktreeKey || currentKey;
      if (!/^[a-f\d]{24}$/u.test(key) || (request.action === 'create' && request.worktreeKey !== undefined)) {
        return { ok: false, action: request.action, errorCode: 'INVALID_WORKTREE_KEY', message: 'worktree 标识无效；没有运行 Git 命令。' };
      }
      const branch = `sanmao/agent-run-${key}`;
      const worktreePath = path.join(WORKTREE_RELATIVE_ROOT, `run-${key}`);
      let stepIndex = 0;
      const run = (command: string) => input.terminal.run({ command, directory }, {
        signal: request.signal,
        ...(request.onStep ? { receipt: { id: `${request.stepId}:${++stepIndex}`, onStep: request.onStep } } : {}),
      });
      const context: WorktreeContext = {
        action: request.action, branch, worktreeKey: key, worktreePath,
      };

      const gitRoot = await run('git rev-parse --show-toplevel');
      if (!runSucceeded(gitRoot)) return terminalFailure(request.action, gitRoot);
      if (normalizedPath(gitRoot.stdout.trim(), platform) !== normalizedPath(directory, platform)) {
        return { ok: false, action: request.action, errorCode: 'PROJECT_WORKTREE_ROOT_MISMATCH', message: '选中的项目目录不是 Git 仓库根目录；为避免写入授权范围外的仓库，未创建 worktree。' };
      }
      if (!ensureGitMetadataDirectory(directory)) {
        return { ok: false, action: request.action, errorCode: 'PROJECT_WORKTREE_GIT_LAYOUT_UNSUPPORTED', message: '当前 Git 元数据不是普通主工作树目录；隔离 worktree 未创建。' };
      }

      const quotedWorktree = quoteShell(worktreePath, platform);
      const worktreeRoot = path.resolve(directory, WORKTREE_RELATIVE_ROOT);
      const absoluteWorktree = path.resolve(directory, worktreePath);
      const quotedAbsoluteWorktree = quoteShell(absoluteWorktree, platform);
      const gitAtWorktree = (command: string) => `git -C ${quotedWorktree} ${command}`;
      if (!existingWorktreePathIsSafe(directory, worktreePath)) {
        return { ok: false, action: request.action, errorCode: 'PROJECT_WORKTREE_PATH_UNSAFE', message: '隔离路径包含文件或符号链接；没有在该路径运行 Git。' };
      }
      let worktreeMetadata: ReturnType<typeof lstatSync> | undefined;
      try { worktreeMetadata = lstatSync(absoluteWorktree); }
      catch (error) {
        if (errorCode(error) !== 'ENOENT') {
          return { ok: false, action: request.action, errorCode: 'PROJECT_WORKTREE_PATH_UNSAFE', message: '隔离路径无法安全读取；没有在该路径运行 Git。' };
        }
      }
      if (!worktreeMetadata && request.action !== 'create') {
        return { ok: false, action: request.action, errorCode: 'PROJECT_WORKTREE_NOT_FOUND', message: '当前 AgentRun 尚无可恢复的隔离 worktree；未运行后续 Git 操作。' };
      }
      const existingRoot = await run(`${gitAtWorktree('rev-parse --show-toplevel')}`);
      const existingWorktree = runSucceeded(existingRoot)
        && normalizedPath(existingRoot.stdout.trim(), platform) === normalizedPath(absoluteWorktree, platform);
      if (!runSucceeded(existingRoot) && (existingRoot.cancelled || existingRoot.timedOut || existingRoot.exitCode === null
        || existingRoot.exitCode !== 128)) {
        return terminalFailure(request.action, existingRoot);
      }
      if (runSucceeded(existingRoot) && !existingWorktree) {
        return { ok: false, action: request.action, errorCode: 'PROJECT_WORKTREE_PATH_COLLISION', message: 'AgentRun 预留的隔离路径已指向其他目录；未覆盖该目录。' };
      }
      if (existingWorktree) {
        const existingBranch = await run(gitAtWorktree('branch --show-current'));
        if (!runSucceeded(existingBranch) || existingBranch.stdout.trim() !== branch) {
          return { ok: false, action: request.action, errorCode: 'PROJECT_WORKTREE_OWNER_MISMATCH', message: '隔离目录存在但分支归属不匹配；未读取或覆盖该目录。' };
        }
        if (request.action === 'create') return worktreeResult(context, '已续接当前 AgentRun 的隔离 worktree。', { reused: true });
      } else if (request.action !== 'create') {
        return { ok: false, action: request.action, errorCode: 'PROJECT_WORKTREE_NOT_FOUND', message: '当前 AgentRun 尚无可恢复的隔离 worktree；未运行后续 Git 操作。' };
      }

      if (request.action === 'create') {
        const status = await run('git status --porcelain=v1 --untracked-files=all');
        if (!runSucceeded(status)) return terminalFailure(request.action, status);
        if (status.stdout.trim()) {
          return { ok: false, action: request.action, errorCode: 'PROJECT_WORKTREE_MAIN_DIRTY', message: '主工作区存在未提交变更。为避免隔离任务遗漏或覆盖现有内容，没有创建 worktree；可以继续在原授权目录工作。' };
        }
        const ignoreCheck = await run(`git check-ignore --quiet -- ${quotedWorktree}`);
        if (ignoreCheck.exitCode === 1) {
          if (!ensureWorktreeIgnored(directory)) {
            return { ok: false, action: request.action, errorCode: 'PROJECT_WORKTREE_EXCLUDE_FAILED', message: '无法安全配置项目本地 Git 忽略规则；没有创建 worktree。' };
          }
        } else if (!runSucceeded(ignoreCheck)) {
          return terminalFailure(request.action, ignoreCheck);
        }
        if (!ensureSafeDirectory(directory, WORKTREE_RELATIVE_ROOT)) {
          return { ok: false, action: request.action, errorCode: 'PROJECT_WORKTREE_PATH_UNSAFE', message: '隔离目录的父路径包含文件或符号链接；没有创建 worktree。' };
        }
        const created = await run(`git worktree add -b ${quoteShell(branch, platform)} ${quotedWorktree} HEAD`);
        if (!runSucceeded(created)) return terminalFailure(request.action, created);
        const verifiedRoot = await run(gitAtWorktree('rev-parse --show-toplevel'));
        const verifiedBranch = verifiedRoot.exitCode === 0
          ? await run(gitAtWorktree('branch --show-current'))
          : undefined;
        if (!verifiedRoot || !verifiedBranch || !runSucceeded(verifiedRoot) || !runSucceeded(verifiedBranch)
          || normalizedPath(verifiedRoot.stdout.trim(), platform) !== normalizedPath(absoluteWorktree, platform)
          || verifiedBranch.stdout.trim() !== branch) {
          return { ok: false, action: request.action, errorCode: 'PROJECT_WORKTREE_CREATE_UNCONFIRMED', message: 'Git 创建命令结束但 worktree 归属核验未通过；没有回收可能已创建的目录。请用 inspect 核对后继续。', worktreePath, branch };
        }
        return worktreeResult(context, '已为当前 AgentRun 创建独立分支和 worktree；可用项目相对路径在隔离区读写与测试。', { reused: false });
      }

      const status = await run(request.action === 'cleanup'
        ? gitAtWorktree('status --porcelain=v1 --untracked-files=all --ignored=matching')
        : gitAtWorktree('status --short --branch --untracked-files=all'));
      if (!runSucceeded(status)) return terminalFailure(request.action, status);
      if (request.action === 'inspect') {
        const diff = await run(gitAtWorktree('diff HEAD --stat'));
        if (!runSucceeded(diff)) return terminalFailure(request.action, diff);
        return worktreeResult(context, '已读取当前 AgentRun worktree 状态和差异摘要。', {
          status: shortened(status.stdout),
          diffStat: shortened(diff.stdout, 4_000) || '当前没有已跟踪差异；请查看 status 中的未跟踪文件。',
        });
      }

      if (request.action === 'cleanup') {
        if (status.stdout.trim() || status.outputTruncated) {
          return {
            ok: false,
            action: request.action,
            errorCode: 'PROJECT_WORKTREE_DIRTY',
            worktreeKey: key,
            worktreePath,
            branch,
            message: '隔离 worktree 含有未提交内容；没有删除文件或目录，请先检查或恢复。',
          };
        }
        const removed = await run(`git worktree remove -- ${quotedWorktree}`);
        if (!runSucceeded(removed)) return terminalFailure(request.action, removed);
        try {
          lstatSync(absoluteWorktree);
          return {
            ok: false,
            action: request.action,
            errorCode: 'PROJECT_WORKTREE_CLEANUP_UNCONFIRMED',
            worktreeKey: key,
            worktreePath,
            branch,
            message: 'Git 命令结束但隔离目录仍存在；没有继续清理，请核对项目状态。',
          };
        } catch (error) {
          if (errorCode(error) !== 'ENOENT') return {
            ok: false,
            action: request.action,
            errorCode: 'PROJECT_WORKTREE_CLEANUP_UNCONFIRMED',
            worktreeKey: key,
            worktreePath,
            branch,
            message: 'Git 命令结束但隔离目录状态无法确认；没有继续清理，请核对项目状态。',
          };
        }
        return worktreeResult(context, '已回收无未提交内容的隔离 worktree；Git 分支保留。', { branchRetained: true });
      }

      const staged = await run(gitAtWorktree('add -A'));
      if (!runSucceeded(staged)) return terminalFailure(request.action, staged);
      const changed = await run(gitAtWorktree('diff --cached --name-status HEAD'));
      if (!runSucceeded(changed)) return terminalFailure(request.action, changed);
      if (!changed.stdout.trim()) return worktreeResult(context, '隔离 worktree 没有待应用变更。', { applied: false });

      const patchName = `agent-transfer-${key}-${randomUUID()}.patch`;
      const patchAbsolute = path.join(worktreeRoot, patchName);
      if (!pathInside(worktreeRoot, patchAbsolute) || lstatSync(worktreeRoot).isSymbolicLink()) {
        return { ok: false, action: request.action, errorCode: 'PROJECT_WORKTREE_PATCH_PATH_UNSAFE', message: '差异文件路径无法安全核验；没有修改主工作区。' };
      }
      const patchRelative = path.relative(directory, patchAbsolute);
      const patchForCommand = quoteShell(patchAbsolute, platform);
      const exportPatch = await run(`${gitAtWorktree(`diff --cached --binary HEAD --output=${patchForCommand}`)}`);
      if (!runSucceeded(exportPatch)) return terminalFailure(request.action, exportPatch);
      let patchMetadata;
      try { patchMetadata = lstatSync(patchAbsolute); }
      catch { return { ok: false, action: request.action, errorCode: 'PROJECT_WORKTREE_PATCH_MISSING', message: 'Git 没有生成可校验的差异文件；主工作区未修改。' }; }
      if (!patchMetadata.isFile() || patchMetadata.isSymbolicLink() || patchMetadata.size > 67_108_864) {
        return { ok: false, action: request.action, errorCode: 'PROJECT_WORKTREE_PATCH_INVALID', message: '差异文件不是安全的普通文件或超过 64 MiB；主工作区未修改，worktree 保留。', patchPath: patchRelative };
      }
      const patchCheck = await run(`git apply --check -- ${patchForCommand}`);
      if (!runSucceeded(patchCheck)) {
        const reverseCheck = await run(`git apply --reverse --check -- ${patchForCommand}`);
        if (runSucceeded(reverseCheck)) {
          unlinkSync(patchAbsolute);
          return worktreeResult(context, '该 worktree 差异已经应用到主工作区；没有重复写入。', { alreadyApplied: true });
        }
        return {
          ok: false,
          action: request.action,
          errorCode: 'PROJECT_WORKTREE_APPLY_CONFLICT',
          ...(patchCheck.exitCode !== null ? { exitCode: patchCheck.exitCode } : {}),
          message: '差异检查未通过，主工作区没有改动；worktree 与差异文件已保留，可修复冲突后重试。',
          worktreePath,
          branch,
          patchPath: patchRelative,
        };
      }
      const applied = await run(`git apply -- ${patchForCommand}`);
      if (!runSucceeded(applied)) {
        return {
          ok: false,
          action: request.action,
          errorCode: 'PROJECT_WORKTREE_APPLY_UNCONFIRMED',
          ...(applied.exitCode !== null ? { exitCode: applied.exitCode } : {}),
          message: 'git apply --check 已通过，但应用结果没有确认；worktree 和差异文件均保留。请 inspect 主工作区后再决定是否重试。',
          worktreePath,
          branch,
          patchPath: patchRelative,
        };
      }
      unlinkSync(patchAbsolute);
      const appliedStat = await run('git diff --stat');
      return worktreeResult(context, '差异已通过 git apply --check 并应用到当前项目；worktree 仍保留供恢复。', {
        applied: true,
        diffStat: runSucceeded(appliedStat) ? shortened(appliedStat.stdout, 4_000) : undefined,
      });
    },
  };
}
