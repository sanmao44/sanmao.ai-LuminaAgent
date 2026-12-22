import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { lstatSync, realpathSync, mkdtempSync, rmSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { filesystemPathProblem } from '@/lib/mcp/filesystem-policy';
import type { AgentCommandStepListener } from '@/packages/contracts/local-command';
import type {
  AgentProjectWorktreeApplyResult,
  AgentProjectWorktreeIdentity,
  AgentProjectWorktreeInfrastructurePort,
} from '@/packages/contracts/project-worktree';

const MAX_GIT_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_GIT_STDERR_BYTES = 64 * 1024;
const GIT_TIMEOUT_MS = 30_000;

/** Host path semantics and stable identifiers stay outside the framework-free Tool Runtime. */
export const projectWorktreeInfrastructure: AgentProjectWorktreeInfrastructurePort = {
  canonicalPath(value) {
    const normalized = value.replace(/\\/gu, path.sep).replace(/\//gu, path.sep);
    if (!path.isAbsolute(normalized) || /[\u0000-\u001f\u007f]/u.test(normalized)) return null;
    return path.resolve(normalized);
  },
  pathKey(value) {
    const normalized = path.resolve(value).replace(/\\/gu, '/').replace(/\/+$/u, '');
    return process.platform === 'win32' || process.platform === 'darwin' ? normalized.toLocaleLowerCase() : normalized;
  },
  isWithin(parent, child) {
    const relative = path.relative(parent, child);
    return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
  },
  validateCreateTarget(parent, relativePath) {
    if (!relativePath || path.isAbsolute(relativePath) || /^[a-z]:/iu.test(relativePath)
      || relativePath.split(/[\\/]/u).some((part) => !part || part === '.' || part === '..')) return false;
    try {
      const root = path.resolve(parent);
      if (realpathSync.native(root) !== root) return false;
      let current = root;
      for (const segment of relativePath.split(/[\\/]/u)) {
        current = path.join(current, segment);
        try {
          const info = lstatSync(current);
          if (!info.isDirectory() || info.isSymbolicLink()) return false;
        } catch (error) {
          if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return true;
          return false;
        }
      }
      return true;
    } catch { return false; }
  },
  reserve(runId, projectDirectory) {
    const id = createHash('sha256').update(runId, 'utf8').digest('hex').slice(0, 20);
    const relativePath = `.sanmao-agent-worktrees/agent-${id}`;
    return {
      relativePath,
      branch: `sanmao/agent-${id}`,
      targetDirectory: path.resolve(projectDirectory, '.sanmao-agent-worktrees', `agent-${id}`),
    };
  },
  applyChanges: applyWorktreeChanges,
};

type GitResult = {
  exitCode: number | null;
  stdout: Buffer;
  stderr: Buffer;
  truncated: boolean;
  timedOut: boolean;
  cancelled: boolean;
  spawnFailed: boolean;
};

type DiffChange = { kind: 'A' | 'M' | 'D' | 'T'; path: string };

function runGit(input: {
  directory: string;
  args: string[];
  signal: AbortSignal;
  stdin?: Buffer;
  env?: Record<string, string | undefined>;
  onStep?: AgentCommandStepListener;
  stepId?: string;
}): Promise<GitResult> {
  const startedAt = Date.now();
  const emitStep = (result?: GitResult) => {
    if (!input.onStep || !input.stepId) return;
    const state = !result ? 'running'
      : result.cancelled ? 'cancelled'
        : result.timedOut ? 'timed_out'
          : result.exitCode === 0 && !result.spawnFailed && !result.truncated ? 'succeeded'
            : result.exitCode === null ? 'unknown' : 'failed';
    try {
      input.onStep({
        id: input.stepId,
        label: 'Git ' + input.args.slice(0, 3).join(' ').slice(0, 94),
        executable: 'git',
        args: input.args,
        directory: input.directory,
        state,
        exitCode: result?.exitCode ?? null,
        durationMs: result ? Math.max(0, Date.now() - startedAt) : 0,
        stdout: result ? result.stdout.toString('utf8') : '',
        stderr: result ? result.stderr.toString('utf8') : '',
        outputTruncated: result?.truncated ?? false,
        ...(result?.spawnFailed ? { error: 'Git 进程无法启动。' } : {}),
      });
    } catch { /* Observability cannot change the Git result. */ }
  };
  return new Promise((resolve) => {
    emitStep();
    if (input.signal.aborted) {
      const result = { exitCode: null, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), truncated: false, timedOut: false, cancelled: true, spawnFailed: false };
      emitStep(result);
      resolve(result);
      return;
    }
    let child;
    try {
      child = spawn('git', input.args, {
        cwd: input.directory,
        env: input.env ? { ...process.env, ...input.env } : process.env,
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch {
      const result = { exitCode: null, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), truncated: false, timedOut: false, cancelled: false, spawnFailed: true };
      emitStep(result);
      resolve(result);
      return;
    }

    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let truncated = false;
    let timedOut = false;
    let cancelled = false;
    let spawnFailed = false;
    let settled = false;
    const stop = () => { try { child.kill(); } catch { /* process may already be closed */ } };
    const timer = setTimeout(() => { timedOut = true; stop(); }, GIT_TIMEOUT_MS);
    const onAbort = () => { cancelled = true; stop(); };
    input.signal.addEventListener('abort', onAbort, { once: true });
    child.once('error', () => { spawnFailed = true; });
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_GIT_OUTPUT_BYTES) { truncated = true; stop(); return; }
      stdout.push(Buffer.from(chunk));
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrBytes > MAX_GIT_STDERR_BYTES) { truncated = true; stop(); return; }
      stderr.push(Buffer.from(chunk));
    });
    child.once('close', (exitCode) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      input.signal.removeEventListener('abort', onAbort);
      const result = {
        exitCode,
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr),
        truncated,
        timedOut,
        cancelled,
        spawnFailed,
      };
      emitStep(result);
      resolve(result);
    });
    child.stdin.on('error', () => { /* Git may reject the patch before consuming all input. */ });
    child.stdin.end(input.stdin);
  });
}

function succeeded(result: GitResult): boolean {
  return result.exitCode === 0 && !result.truncated && !result.timedOut && !result.cancelled && !result.spawnFailed;
}

function decodeUtf8(value: Buffer): string | null {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(value); }
  catch { return null; }
}

function failure(error: string, errorCode: string): AgentProjectWorktreeApplyResult {
  return { ok: false, error, errorCode };
}

function parseWorktreeRegistration(output: string, expectedPath: string, expectedBranch: string): boolean {
  if (!output.endsWith('\0')) return false;
  const matches: Array<{ path: string; branch?: string }> = [];
  let fields: string[] = [];
  const finish = () => {
    if (!fields.length) return;
    const pathFields = fields.filter((field) => field.startsWith('worktree '));
    const branchFields = fields.filter((field) => field.startsWith('branch '));
    if (pathFields.length !== 1 || branchFields.length > 1) {
      fields = [];
      return;
    }
    const location = projectWorktreeInfrastructure.canonicalPath(pathFields[0].slice('worktree '.length));
    const branchRef = branchFields[0]?.slice('branch '.length);
    if (location && (!branchRef || branchRef.startsWith('refs/heads/'))) {
      matches.push({ path: location, ...(branchRef ? { branch: branchRef.slice('refs/heads/'.length) } : {}) });
    }
    fields = [];
  };
  for (const token of output.split('\0')) {
    if (!token) { finish(); continue; }
    if (token.startsWith('worktree ')) finish();
    if (!fields.length && !token.startsWith('worktree ')) return false;
    fields.push(token);
  }
  finish();
  const registered = matches.filter((entry) => projectWorktreeInfrastructure.pathKey(entry.path) === projectWorktreeInfrastructure.pathKey(expectedPath)
    && entry.branch === expectedBranch);
  return registered.length === 1;
}

function parseChanges(output: Buffer): DiffChange[] | null {
  if (!output.length) return [];
  const text = decodeUtf8(output);
  if (text === null || !text.endsWith('\0')) return null;
  const fields = text.slice(0, -1).split('\0');
  const changes: DiffChange[] = [];
  for (let index = 0; index < fields.length;) {
    const kind = fields[index++];
    const relativePath = fields[index++];
    if (!relativePath || !['A', 'M', 'D', 'T'].includes(kind)) return null;
    changes.push({ kind: kind as DiffChange['kind'], path: relativePath });
    if (changes.length > 512) return null;
  }
  return changes;
}

function safeRelativePath(value: string): boolean {
  if (!value || value.length > 1_024 || value.includes('\\') || /[\u0000-\u001f\u007f]/u.test(value)
    || path.posix.isAbsolute(value) || path.win32.isAbsolute(value) || /^[a-z]:/iu.test(value)) return false;
  const segments = value.split('/');
  return segments.every((segment) => segment && segment !== '.' && segment !== '..' && !/[<>:"|?*]/u.test(segment)
    && !/[. ]$/u.test(segment) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu.test(segment));
}

async function hasSafeFilePath(root: string, relativePath: string): Promise<boolean> {
  if (!safeRelativePath(relativePath)) return false;
  let current = root;
  const segments = relativePath.split('/');
  for (const segment of segments.slice(0, -1)) {
    current = path.join(current, segment);
    try {
      const info = await lstat(current);
      if (!info.isDirectory() || info.isSymbolicLink()) return false;
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return true;
      return false;
    }
  }
  current = path.join(current, segments.at(-1)!);
  try {
    const info = await lstat(current);
    return info.isFile() && !info.isSymbolicLink();
  } catch (error) {
    return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
  }
}

function statusCount(changes: DiffChange[], kind: DiffChange['kind']): number {
  return changes.filter((change) => change.kind === kind).length;
}

async function applyWorktreeChanges(input: {
  projectDirectory: string;
  worktreeDirectory: string;
  identity: AgentProjectWorktreeIdentity;
  signal: AbortSignal;
  onStep?: AgentCommandStepListener;
}): Promise<AgentProjectWorktreeApplyResult> {
  let stepSequence = 0;
  const stepPrefix = createHash('sha256').update(input.identity.branch).digest('hex').slice(0, 12);
  const git = (request: Omit<Parameters<typeof runGit>[0], 'onStep' | 'stepId'>) => runGit({
    ...request,
    ...(input.onStep ? { onStep: input.onStep, stepId: 'worktree-apply-' + stepPrefix + '-' + (++stepSequence) } : {}),
  });
  const projectDirectory = projectWorktreeInfrastructure.canonicalPath(input.projectDirectory);
  const worktreeDirectory = projectWorktreeInfrastructure.canonicalPath(input.worktreeDirectory);
  if (!projectDirectory || !worktreeDirectory || !projectWorktreeInfrastructure.isWithin(projectDirectory, worktreeDirectory)) {
    return failure('工作区路径无法复核；没有写入原项目。', 'PROJECT_WORKTREE_APPLY_PATH_INVALID');
  }
  if (!/^[a-f0-9]{12,64}$/u.test(input.identity.baseCommit) || !/^sanmao\/agent-[a-f0-9]{20}$/u.test(input.identity.branch)) {
    return failure('保存的 AgentRun worktree 身份无效；没有写入原项目。', 'PROJECT_WORKTREE_IDENTITY_INVALID');
  }
  try {
    if (projectWorktreeInfrastructure.pathKey(realpathSync.native(projectDirectory)) !== projectWorktreeInfrastructure.pathKey(projectDirectory)
      || projectWorktreeInfrastructure.pathKey(realpathSync.native(worktreeDirectory)) !== projectWorktreeInfrastructure.pathKey(worktreeDirectory)) {
      return failure('项目或 worktree 经符号链接/重解析路径指向其他位置；没有写入。', 'PROJECT_WORKTREE_APPLY_PATH_INVALID');
    }
  } catch {
    return failure('项目或 worktree 已不存在；没有写入。', 'PROJECT_WORKTREE_APPLY_PATH_INVALID');
  }

  const rootResult = await git({ directory: projectDirectory, args: ['rev-parse', '--show-toplevel'], signal: input.signal });
  const rootText = succeeded(rootResult) ? decodeUtf8(rootResult.stdout)?.trim() : null;
  const repositoryRoot = rootText ? projectWorktreeInfrastructure.canonicalPath(rootText) : null;
  if (!repositoryRoot || !projectWorktreeInfrastructure.isWithin(repositoryRoot, projectDirectory)) {
    return failure('无法确认原项目的 Git 仓库边界；没有写入。', 'PROJECT_WORKTREE_APPLY_ROOT_INVALID');
  }
  const worktreeRootResult = await git({ directory: worktreeDirectory, args: ['rev-parse', '--show-toplevel'], signal: input.signal });
  const worktreeRootText = succeeded(worktreeRootResult) ? decodeUtf8(worktreeRootResult.stdout)?.trim() : null;
  const worktreeRoot = worktreeRootText ? projectWorktreeInfrastructure.canonicalPath(worktreeRootText) : null;
  if (!worktreeRoot || projectWorktreeInfrastructure.pathKey(worktreeRoot) !== projectWorktreeInfrastructure.pathKey(worktreeDirectory)) {
    return failure('隔离 worktree 根目录无法复核；没有写入。', 'PROJECT_WORKTREE_APPLY_TARGET_INVALID');
  }

  const baseResult = await git({
    directory: repositoryRoot,
    args: ['rev-parse', '--verify', `${input.identity.baseCommit}^{commit}`],
    signal: input.signal,
  });
  const baseCommit = succeeded(baseResult) ? decodeUtf8(baseResult.stdout)?.trim().toLowerCase() : undefined;
  if (!baseCommit || !/^[a-f0-9]{40,64}$/u.test(baseCommit) || !baseCommit.startsWith(input.identity.baseCommit)) {
    return failure('worktree 基准提交无法复核；没有写入。', 'PROJECT_WORKTREE_APPLY_BASE_INVALID');
  }
  const projectHeadResult = await git({ directory: repositoryRoot, args: ['rev-parse', '--verify', 'HEAD'], signal: input.signal });
  const projectHead = succeeded(projectHeadResult) ? decodeUtf8(projectHeadResult.stdout)?.trim().toLowerCase() : undefined;
  if (projectHead !== baseCommit) {
    return failure('原项目的 Git 基准已变化；为避免覆盖其他任务，保留 worktree 并停止应用。', 'PROJECT_WORKTREE_APPLY_BASE_MOVED');
  }
  const worktreeBranchResult = await git({ directory: worktreeRoot, args: ['symbolic-ref', '--quiet', '--short', 'HEAD'], signal: input.signal });
  const worktreeBranch = succeeded(worktreeBranchResult) ? decodeUtf8(worktreeBranchResult.stdout)?.trim() : undefined;
  if (worktreeBranch !== input.identity.branch) {
    return failure('worktree 当前分支与本 AgentRun 身份不匹配；没有写入。', 'PROJECT_WORKTREE_APPLY_BRANCH_INVALID');
  }
  const worktreeHeadResult = await git({ directory: worktreeRoot, args: ['rev-parse', '--verify', 'HEAD'], signal: input.signal });
  const worktreeHead = succeeded(worktreeHeadResult) ? decodeUtf8(worktreeHeadResult.stdout)?.trim().toLowerCase() : undefined;
  if (!worktreeHead || !/^[a-f0-9]{40,64}$/u.test(worktreeHead)) {
    return failure('worktree HEAD 无法复核；没有写入。', 'PROJECT_WORKTREE_APPLY_HEAD_INVALID');
  }
  const ancestry = await git({ directory: worktreeRoot, args: ['merge-base', '--is-ancestor', baseCommit, worktreeHead], signal: input.signal });
  if (!succeeded(ancestry)) return failure('worktree 已偏离保存的基准历史；没有写入。', 'PROJECT_WORKTREE_APPLY_HISTORY_INVALID');

  const registration = await git({ directory: repositoryRoot, args: ['worktree', 'list', '--porcelain', '-z'], signal: input.signal });
  const registrationText = succeeded(registration) ? decodeUtf8(registration.stdout) : null;
  if (!registrationText || !parseWorktreeRegistration(registrationText, worktreeRoot, input.identity.branch)) {
    return failure('Git 未能完整确认本 AgentRun worktree 的登记；没有写入。', 'PROJECT_WORKTREE_APPLY_REGISTRATION_INVALID');
  }

  const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'sanmao-agent-worktree-diff-'));
  try {
    const indexPath = path.join(temporaryDirectory, 'index');
    const indexEnv = { GIT_INDEX_FILE: indexPath };
    const readTree = await git({ directory: worktreeRoot, args: ['read-tree', 'HEAD'], signal: input.signal, env: indexEnv });
    if (!succeeded(readTree)) return failure('无法准备隔离的只读差异索引；没有写入。', 'PROJECT_WORKTREE_APPLY_DIFF_FAILED');
    const addIntent = await git({ directory: worktreeRoot, args: ['add', '--intent-to-add', '--', '.'], signal: input.signal, env: indexEnv });
    if (!succeeded(addIntent)) return failure('无法核对 worktree 中的新文件；没有写入。', 'PROJECT_WORKTREE_APPLY_DIFF_FAILED');
    const names = await git({
      directory: worktreeRoot,
      args: ['diff', '--name-status', '-z', '--no-renames', baseCommit, '--'],
      signal: input.signal,
      env: indexEnv,
    });
    const changes = succeeded(names) ? parseChanges(names.stdout) : null;
    if (!changes) return failure('worktree 差异无法完整读取；没有写入。', 'PROJECT_WORKTREE_APPLY_DIFF_INVALID');
    if (!changes.length) {
      return { ok: true, applied: false, alreadyApplied: false, changedFiles: 0, added: 0, modified: 0, deleted: 0,
        message: '该 worktree 没有可带回的改动。' };
    }

    for (const change of changes) {
      const target = path.resolve(repositoryRoot, ...change.path.split('/'));
      if (!safeRelativePath(change.path) || !projectWorktreeInfrastructure.isWithin(projectDirectory, target)
        || filesystemPathProblem(target, { roots: [projectDirectory] }) !== null
        || !await hasSafeFilePath(worktreeRoot, change.path)
        || !await hasSafeFilePath(projectDirectory, path.relative(projectDirectory, target).split(path.sep).join('/')) ) {
        return failure('差异包含越界、敏感或非普通文件路径；没有写入任何文件。', 'PROJECT_WORKTREE_APPLY_PATH_REJECTED');
      }
    }

    const patchResult = await git({
      directory: worktreeRoot,
      args: ['diff', '--binary', '--full-index', '--no-ext-diff', '--no-renames', baseCommit, '--'],
      signal: input.signal,
      env: indexEnv,
    });
    if (!succeeded(patchResult) || patchResult.stdout.length > MAX_GIT_OUTPUT_BYTES) {
      return failure('worktree 差异超过安全读取上限或读取失败；没有写入。', 'PROJECT_WORKTREE_APPLY_DIFF_FAILED');
    }
    const patchText = decodeUtf8(patchResult.stdout);
    if (patchText === null || /(?:^|\n)(?:old|new) file mode 120000(?:\n|$)/u.test(patchText)) {
      return failure('worktree 差异包含无效内容或符号链接；没有写入。', 'PROJECT_WORKTREE_APPLY_LINK_REJECTED');
    }
    if (!patchResult.stdout.length) {
      return { ok: true, applied: false, alreadyApplied: false, changedFiles: 0, added: 0, modified: 0, deleted: 0,
        message: 'worktree 没有生成可应用的完整 Git 差异；没有写入。' };
    }

    const check = await git({ directory: repositoryRoot, args: ['apply', '--check', '--binary', '-'], signal: input.signal, stdin: patchResult.stdout });
    if (!succeeded(check)) {
      const reverse = await git({ directory: repositoryRoot, args: ['apply', '--reverse', '--check', '--binary', '-'], signal: input.signal, stdin: patchResult.stdout });
      if (succeeded(reverse)) {
        return { ok: true, applied: false, alreadyApplied: true, changedFiles: changes.length,
          added: statusCount(changes, 'A'), modified: statusCount(changes, 'M') + statusCount(changes, 'T'), deleted: statusCount(changes, 'D'),
          message: '这些 worktree 改动已在原项目中；确认现有 Git 差异后没有重复写入。' };
      }
      return failure('原项目已有重叠改动或补丁无法安全应用；保留双方文件与 worktree，未应用差异。', 'PROJECT_WORKTREE_APPLY_CONFLICT');
    }
    for (const change of changes) {
      const target = path.resolve(repositoryRoot, ...change.path.split('/'));
      if (!await hasSafeFilePath(projectDirectory, path.relative(projectDirectory, target).split(path.sep).join('/'))) {
        return failure('应用前目标路径已变化或包含链接；没有写入。', 'PROJECT_WORKTREE_APPLY_PATH_CHANGED');
      }
    }
    const applied = await git({ directory: repositoryRoot, args: ['apply', '--binary', '-'], signal: input.signal, stdin: patchResult.stdout });
    if (!succeeded(applied)) {
      return failure(applied.cancelled ? '应用过程已取消；请复核原项目和 worktree 后再继续。'
        : applied.timedOut ? '应用过程超时；请复核原项目和 worktree 后再继续。'
          : 'Git 应用差异失败；保留 worktree，未报告完成。', 'PROJECT_WORKTREE_APPLY_FAILED');
    }
    const reverse = await git({ directory: repositoryRoot, args: ['apply', '--reverse', '--check', '--binary', '-'], signal: input.signal, stdin: patchResult.stdout });
    if (!succeeded(reverse)) return failure('Git 已返回应用成功，但最终差异无法反向核验；请复核原项目后再继续。', 'PROJECT_WORKTREE_APPLY_VERIFY_FAILED');
    return {
      ok: true,
      applied: true,
      alreadyApplied: false,
      changedFiles: changes.length,
      added: statusCount(changes, 'A'),
      modified: statusCount(changes, 'M') + statusCount(changes, 'T'),
      deleted: statusCount(changes, 'D'),
      message: `已把本 AgentRun worktree 的 ${changes.length} 个文件改动应用到原项目，未创建 Git 提交；worktree 保留供复核。`,
    };
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true, maxRetries: 5 });
  }
}