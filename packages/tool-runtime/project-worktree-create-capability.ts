import type { AgentCommandReceipt } from '../contracts/local-command';
import { readAgentProjectWorkspaceSnapshot, type AgentProjectTerminalPort, type AgentProjectWorkspaceSnapshot } from '../contracts/project-terminal';
import { readAgentProjectWorktreeIdentity, type AgentProjectWorktreeCreateResult, type AgentProjectWorktreeIdentity, type AgentProjectWorktreeInfrastructurePort } from '../contracts/project-worktree';
import type { ChatMessage } from '../contracts/chat';
import type { ToolRuntimeCall } from './runtime';

const GIT_PREFIX = 'git --no-pager --no-optional-locks -c color.ui=false -c core.fsmonitor=false';
const ROOT_COMMAND = `${GIT_PREFIX} rev-parse --show-toplevel`;
const LIST_COMMAND = `${GIT_PREFIX} worktree list --porcelain -z`;

type ParsedWorktree = { path: string; head: string; branch?: string; detached: boolean };

function toolMessage(callId: string | undefined, payload: AgentProjectWorktreeCreateResult): ChatMessage {
  return { role: 'tool', tool_call_id: callId, content: JSON.stringify(payload) };
}

function failure(callId: string | undefined, error: string, errorCode: string) {
  const result: AgentProjectWorktreeCreateResult = { ok: false, error, errorCode };
  return { message: toolMessage(callId, result), result };
}

function parseWorktrees(output: string, canonicalPath: (value: string) => string | null): { entries: ParsedWorktree[]; malformed: boolean } {
  const entries: ParsedWorktree[] = [];
  let malformed = !output.endsWith('\0');
  let fields: string[] = [];
  const finish = () => {
    if (!fields.length) return;
    const pathFields = fields.filter((field) => field.startsWith('worktree '));
    const headFields = fields.filter((field) => field.startsWith('HEAD '));
    const branchFields = fields.filter((field) => field.startsWith('branch '));
    const location = pathFields.length === 1 ? canonicalPath(pathFields[0].slice('worktree '.length)) : null;
    const head = headFields.length === 1 ? headFields[0].slice('HEAD '.length) : '';
    const branchRef = branchFields.length === 1 ? branchFields[0].slice('branch '.length) : undefined;
    const detached = fields.includes('detached');
    if (!location || !/^[a-f0-9]{40,64}$/iu.test(head) || headFields.length !== 1 || branchFields.length > 1
      || (branchRef && !branchRef.startsWith('refs/heads/')) || Boolean(branchRef) === detached) {
      malformed = true;
    } else {
      entries.push({
        path: location,
        head: head.toLowerCase(),
        ...(branchRef ? { branch: branchRef.slice('refs/heads/'.length) } : {}),
        detached,
      });
    }
    fields = [];
  };

  for (const token of output.split('\0')) {
    if (!token) {
      finish();
      continue;
    }
    if (token.startsWith('worktree ')) finish();
    if (!fields.length && !token.startsWith('worktree ')) {
      malformed = true;
      continue;
    }
    fields.push(token);
  }
  finish();
  return { entries, malformed };
}

async function snapshotWorkspace(port: AgentProjectTerminalPort, directory: string): Promise<AgentProjectWorkspaceSnapshot | null> {
  if (!port.snapshotWorkspace) return null;
  try { return readAgentProjectWorkspaceSnapshot(await port.snapshotWorkspace(directory)); }
  catch { return null; }
}

/** Create one AgentRun-scoped Git worktree and verify that Git registered it. */
export async function executeProjectWorktreeCreateCapability(input: {
  call: ToolRuntimeCall;
  signal: AbortSignal;
  port?: AgentProjectTerminalPort;
  directory?: string;
  runId?: string | null;
  worktree?: AgentProjectWorktreeInfrastructurePort;
  /** Resume mode may reuse an existing registered worktree but must never create one. */
  existingOnly?: boolean;
  expectedIdentity?: AgentProjectWorktreeIdentity;
  onStep?: AgentCommandReceipt['onStep'];
}) {
  const { call, port, directory } = input;
  const expectedIdentity = input.expectedIdentity === undefined ? undefined : readAgentProjectWorktreeIdentity(input.expectedIdentity);
  if (input.expectedIdentity !== undefined && !expectedIdentity) {
    return failure(call.id, '保存的 worktree 身份格式无效；没有切换执行目录。', 'PROJECT_WORKTREE_IDENTITY_INVALID');
  }
  const runId = typeof input.runId === 'string' && input.runId.trim() ? input.runId.trim() : '';
  const worktree = input.worktree;
  if (!port || !directory || !runId || runId.length > 512) {
    return failure(call.id, '创建 worktree 需要当前 AgentRun 和已授权项目终端；没有改动项目。', 'PROJECT_WORKTREE_CREATE_UNAVAILABLE');
  }
  const selectedRoots = port.listAuthorizedRoots();
  const selection = port.validateDirectory(directory, selectedRoots);
  if (!selection.ok || selection.directory !== directory) {
    return failure(call.id, '当前项目授权已失效；没有创建 worktree。', 'PROJECT_PATH_REJECTED');
  }

  const authorizedProjectDirectory = selection.directory;
  if (!worktree) return failure(call.id, '当前运行时没有 worktree 路径适配器；没有改动项目。', 'PROJECT_WORKTREE_CREATE_UNAVAILABLE');
  const reservation = worktree.reserve(runId, authorizedProjectDirectory);
  if (!reservation || !worktree.isWithin(authorizedProjectDirectory, reservation.targetDirectory)) {
    return failure(call.id, '平台生成的 worktree 路径超出已授权项目；没有创建。', 'PROJECT_PATH_REJECTED');
  }
  const { relativePath, branch, targetDirectory } = reservation;
  if (expectedIdentity && (expectedIdentity.relativePath !== relativePath || expectedIdentity.branch !== branch)) {
    return failure(call.id, '保存的 worktree 身份与本 AgentRun 不匹配；没有切换执行目录。', 'PROJECT_WORKTREE_IDENTITY_MISMATCH');
  }
  if (!worktree.validateCreateTarget(authorizedProjectDirectory, relativePath)) {
    return failure(call.id, 'worktree 目标路径中的现有目录包含符号链接、重解析点或非目录文件；没有创建。', 'PROJECT_WORKTREE_TARGET_PATH_INVALID');
  }

  const run = async (command: string, suffix: string, readOnly: boolean, cwd = authorizedProjectDirectory) => {
    const receipt: AgentCommandReceipt | undefined = input.onStep
      ? { id: `worktree-create:${String(call.id || 'call')}:${suffix}`, onStep: input.onStep }
      : undefined;
    try {
      const result = await port.run({ command, directory: cwd }, {
        signal: input.signal,
        readOnly,
        timeoutMs: 20_000,
        ...(receipt ? { receipt } : {}),
      });
      if (result.command !== command || result.directory !== cwd || result.timedOut || result.cancelled
        || result.exitCode !== 0 || result.error || result.outputTruncated) return null;
      return result;
    } catch (error) {
      if (input.signal.aborted) throw input.signal.reason || error;
      return null;
    }
  };

  const rootResult = await run(ROOT_COMMAND, 'root', true);
  const repositoryRoot = rootResult ? worktree.canonicalPath(rootResult.stdout.trim()) : null;
  if (!repositoryRoot || !worktree.isWithin(repositoryRoot, directory)) {
    return failure(call.id, '无法确认当前已授权目录属于 Git 仓库；没有创建 worktree。', 'PROJECT_WORKTREE_ROOT_INVALID');
  }
  const listResult = await run(LIST_COMMAND, 'before-list', true);
  if (!listResult) return failure(call.id, 'Git worktree 清单无法完整读取；没有创建 worktree。', 'PROJECT_WORKTREE_LIST_FAILED');
  const before = parseWorktrees(listResult.stdout, worktree.canonicalPath);
  const current = before.entries.find((entry) => worktree.pathKey(entry.path) === worktree.pathKey(repositoryRoot));
  if (before.malformed || !current) {
    return failure(call.id, 'Git worktree 清单不完整或未能确认当前仓库；没有创建 worktree。', 'PROJECT_WORKTREE_LIST_INVALID');
  }

  const existingAtTarget = before.entries.filter((entry) => worktree.pathKey(entry.path) === worktree.pathKey(targetDirectory));
  const branchInUse = before.entries.some((entry) => entry.branch === branch && worktree.pathKey(entry.path) !== worktree.pathKey(targetDirectory));
  if (existingAtTarget.length) {
    const existing = existingAtTarget[0];
    if (existingAtTarget.length !== 1 || existing.branch !== branch) {
      return failure(call.id, '平台生成的 worktree 位置已被其他工作树占用；没有覆盖现有内容。', 'PROJECT_WORKTREE_PATH_CONFLICT');
    }
    const targetSelection = port.validateDirectory(targetDirectory, selectedRoots);
    if (!targetSelection.ok || targetSelection.directory !== targetDirectory) {
      return failure(call.id, '已登记的 worktree 不在当前项目授权范围内；没有切换到该目录。', 'PROJECT_PATH_REJECTED');
    }
    const targetRootResult = await run(ROOT_COMMAND, 'verify-existing-root', true, targetDirectory);
    const targetRoot = targetRootResult ? worktree.canonicalPath(targetRootResult.stdout.trim()) : null;
    if (!targetRoot || worktree.pathKey(targetRoot) !== worktree.pathKey(targetDirectory)) {
      return failure(call.id, '已登记的 worktree 未通过仓库根目录复核；没有切换到该目录。', 'PROJECT_WORKTREE_TARGET_INVALID');
    }
    if (expectedIdentity) {
      const base = expectedIdentity.baseCommit;
      const baseResult = await run(`${GIT_PREFIX} rev-parse --verify HEAD`, 'verify-saved-base', true, targetDirectory);
      const head = baseResult?.stdout.trim().toLowerCase();
      const resolvesBase = head && await run(`${GIT_PREFIX} merge-base --is-ancestor ${base} HEAD`, 'verify-saved-base-ancestor', true, targetDirectory);
      if (!head || !/^[a-f0-9]{40,64}$/u.test(head) || !resolvesBase) {
        return failure(call.id, 'worktree 的保存基准提交无法复核；没有恢复到该工作区。', 'PROJECT_WORKTREE_BASE_INVALID');
      }
    }
    const result: AgentProjectWorktreeCreateResult = {
      ok: true, created: false, relativePath, branch, baseCommit: current.head.slice(0, 12),
      message: '本 AgentRun 对应的 worktree 已存在，已复核 Git 登记并继续复用。新 worktree 基于提交创建，原工作区未提交的改动不会自动复制。',
    };
    return { message: toolMessage(call.id, result), result, workingDirectory: targetDirectory,
      workspaceBaseline: await snapshotWorkspace(port, targetDirectory),
      worktreeIdentity: { relativePath, branch, baseCommit: expectedIdentity?.baseCommit || current.head.slice(0, 12) } };
  }
  if (input.existingOnly) {
    return failure(call.id, '原 AgentRun 的 worktree 不存在或未登记；为保持隔离，没有退回主工作区，也没有重建目录。', 'PROJECT_WORKTREE_RESUME_MISSING');
  }
  if (branchInUse) return failure(call.id, '平台生成的 AgentRun 分支已在其他 worktree 使用；没有切换或覆盖分支。', 'PROJECT_WORKTREE_BRANCH_CONFLICT');

  const createCommand = `${GIT_PREFIX} worktree add --quiet -b ${branch} -- ${relativePath}`;
  const created = await run(createCommand, 'create', false);
  if (!created) return failure(call.id, 'Git 未返回可确认的 worktree 创建成功结果；没有继续执行任务。', 'PROJECT_WORKTREE_CREATE_FAILED');

  const afterListResult = await run(LIST_COMMAND, 'verify-list', true);
  const after = afterListResult ? parseWorktrees(afterListResult.stdout, worktree.canonicalPath) : { entries: [], malformed: true };
  const registered = after.entries.filter((entry) => worktree.pathKey(entry.path) === worktree.pathKey(targetDirectory));
  if (after.malformed || registered.length !== 1 || registered[0].branch !== branch) {
    return failure(call.id, 'Git worktree 创建后未通过登记复核；没有把该目录设为本轮执行区。', 'PROJECT_WORKTREE_VERIFY_FAILED');
  }
  const targetSelection = port.validateDirectory(targetDirectory, selectedRoots);
  if (!targetSelection.ok || targetSelection.directory !== targetDirectory
    || !worktree.validateCreateTarget(authorizedProjectDirectory, relativePath)) {
    return failure(call.id, 'Git 已登记 worktree，但项目沙箱未授权新目录；本轮不会在其中执行。', 'PROJECT_WORKTREE_TARGET_NOT_AUTHORIZED');
  }
  const targetRootResult = await run(ROOT_COMMAND, 'verify-root', true, targetDirectory);
  const targetRoot = targetRootResult ? worktree.canonicalPath(targetRootResult.stdout.trim()) : null;
  if (!targetRoot || worktree.pathKey(targetRoot) !== worktree.pathKey(targetDirectory)) {
    return failure(call.id, 'Git 已登记 worktree，但新目录未通过实际仓库根目录复核；本轮不会在其中执行。', 'PROJECT_WORKTREE_TARGET_INVALID');
  }
  const result: AgentProjectWorktreeCreateResult = {
    ok: true, created: true, relativePath, branch, baseCommit: current.head.slice(0, 12),
    message: 'Git 已创建并复核该 worktree。本 AgentRun 后续项目终端命令将运行在此目录。它基于当前提交创建，原工作区未提交的改动不会自动复制。',
  };
  return { message: toolMessage(call.id, result), result, workingDirectory: targetDirectory,
    workspaceBaseline: await snapshotWorkspace(port, targetDirectory),
    worktreeIdentity: { relativePath, branch, baseCommit: expectedIdentity?.baseCommit || current.head.slice(0, 12) } };
}
