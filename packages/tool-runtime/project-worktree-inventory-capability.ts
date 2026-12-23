import type { AgentCommandReceipt } from '../contracts/local-command';
import type { AgentProjectTerminalPort } from '../contracts/project-terminal';
import type { AgentProjectWorktreeEntry, AgentProjectWorktreeInventoryResult } from '../contracts/project-worktree';
import type { ChatMessage } from '../contracts/chat';
import type { ToolRuntimeCall } from './runtime';

const ROOT_COMMAND = 'git --no-pager --no-optional-locks -c color.ui=false -c core.fsmonitor=false rev-parse --show-toplevel';
const LIST_COMMAND = 'git --no-pager --no-optional-locks -c color.ui=false -c core.fsmonitor=false worktree list --porcelain -z';
const MAX_WORKTREES = 100;

type ParsedWorktree = {
  path: string;
  head?: string;
  branch?: string;
  detached: boolean;
  locked: boolean;
  prunable: boolean;
};

function toolMessage(callId: string | undefined, payload: AgentProjectWorktreeInventoryResult): ChatMessage {
  return { role: 'tool', tool_call_id: callId, content: JSON.stringify(payload) };
}

function failure(callId: string | undefined, error: string, errorCode: string) {
  const result: AgentProjectWorktreeInventoryResult = { ok: false, error, errorCode };
  return { message: toolMessage(callId, result), result };
}

function displayPath(value: string): string | null {
  const result = value.replace(/\\/gu, '/').replace(/\/+$/u, '');
  if (!result || /[\u0000-\u001f\u007f]/u.test(result)) return null;
  if (/^(?:\/|[A-Za-z]:\/)/u.test(result)) return result;
  return null;
}

function pathKey(value: string): string {
  const normalized = value.replace(/\\/gu, '/').replace(/\/+$/u, '');
  return process.platform === 'win32' || process.platform === 'darwin' ? normalized.toLocaleLowerCase() : normalized;
}

function relativeTo(parent: string, child: string): string | null {
  const parentKey = pathKey(parent);
  const childKey = pathKey(child);
  if (childKey === parentKey) return '';
  const prefix = parentKey.endsWith('/') ? parentKey : parentKey + '/';
  if (!childKey.startsWith(prefix)) return null;
  const parentDisplay = parent.replace(/\\/gu, '/').replace(/\/+$/u, '');
  return child.replace(/\\/gu, '/').slice(parentDisplay.length + 1);
}

function parseWorktrees(output: string): { entries: ParsedWorktree[]; malformed: boolean } {
  const entries: ParsedWorktree[] = [];
  let malformed = false;
  let fields: string[] = [];
  const finish = () => {
    if (!fields.length) return;
    const pathField = fields.find((field) => field.startsWith('worktree '));
    const path = pathField ? displayPath(pathField.slice('worktree '.length)) : null;
    const headValue = fields.find((field) => field.startsWith('HEAD '))?.slice('HEAD '.length);
    const branchValue = fields.find((field) => field.startsWith('branch '))?.slice('branch '.length);
    const detached = fields.includes('detached');
    if (!path || !headValue || !/^[a-f0-9]{40,64}$/iu.test(headValue) || (Boolean(branchValue) === detached)) {
      malformed = true;
      fields = [];
      return;
    }
    if (fields.filter((field) => field.startsWith('worktree ')).length !== 1
      || fields.filter((field) => field.startsWith('HEAD ')).length !== 1
      || (branchValue && !branchValue.startsWith('refs/heads/'))) {
      malformed = true;
      fields = [];
      return;
    }
    const branch = branchValue?.slice('refs/heads/'.length);
    if (branch && (!branch || /[\u0000-\u001f\u007f]/u.test(branch) || branch.length > 200)) {
      malformed = true;
      fields = [];
      return;
    }
    entries.push({
      path,
      head: headValue.toLowerCase(),
      ...(branch ? { branch } : {}),
      detached,
      locked: fields.some((field) => field === 'locked' || field.startsWith('locked ')),
      prunable: fields.some((field) => field === 'prunable' || field.startsWith('prunable ')),
    });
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
  if (!output.endsWith('\0')) malformed = true;
  return { entries, malformed };
}

function isSensitiveRelativePath(value: string): boolean {
  return value.split('/').some((segment) => segment === '.data' || segment === '.ssh' || segment === '.aws'
    || /^\.env(?:\..*)?$/iu.test(segment) || /(?:secret|credential|private[-_]?key|password)/iu.test(segment));
}

function projectEntry(entry: ParsedWorktree, repositoryRoot: string, externalIndex: number): AgentProjectWorktreeEntry {
  const current = pathKey(entry.path) === pathKey(repositoryRoot);
  const relative = current ? '' : relativeTo(repositoryRoot, entry.path);
  const sensitiveLocation = Boolean(relative && isSensitiveRelativePath(relative));
  const external = relative === null || sensitiveLocation;
  const location = current
    ? '当前项目'
    : !external && relative
      ? `仓库内/${relative}`
      : `项目外 worktree #${externalIndex}（绝对路径已隐藏）`;
  return {
    location,
    current,
    ...(entry.branch ? { branch: entry.branch } : {}),
    ...(entry.head ? { head: entry.head.slice(0, 12) } : {}),
    detached: entry.detached,
    locked: entry.locked,
    prunable: entry.prunable,
  };
}

/** Inspect registered worktrees with fixed read-only Git commands in the selected project. */
export async function executeProjectWorktreeInventoryCapability(input: {
  call: ToolRuntimeCall;
  signal: AbortSignal;
  port?: AgentProjectTerminalPort;
  directory?: string;
  onStep?: AgentCommandReceipt['onStep'];
}) {
  const { call, port, directory } = input;
  if (!port || !directory) return failure(call.id, '当前没有可用的已授权项目终端；worktree 清单未读取。', 'PROJECT_WORKTREE_INVENTORY_UNAVAILABLE');
  const selection = port.validateDirectory(directory, port.listAuthorizedRoots());
  if (!selection.ok || selection.directory !== directory) {
    return failure(call.id, '当前项目授权已失效；worktree 清单未读取。', 'PROJECT_PATH_REJECTED');
  }

  const run = async (command: string, suffix: string) => {
    const receipt: AgentCommandReceipt | undefined = input.onStep
      ? { id: `worktree-inventory:${String(call.id || 'call')}:${suffix}`, onStep: input.onStep }
      : undefined;
    try {
      const result = await port.run({ command, directory }, {
        signal: input.signal,
        readOnly: true,
        timeoutMs: 20_000,
        ...(receipt ? { receipt } : {}),
      });
      if (result.command !== command || result.directory !== directory || result.timedOut || result.cancelled
        || result.exitCode !== 0 || result.error) return null;
      return result;
    } catch (error) {
      if (input.signal.aborted) throw input.signal.reason || error;
      return null;
    }
  };

  const rootResult = await run(ROOT_COMMAND, 'root');
  if (!rootResult || rootResult.outputTruncated) {
    return failure(call.id, '无法确认当前 Git 仓库根目录；worktree 清单未返回。', 'PROJECT_WORKTREE_ROOT_FAILED');
  }
  const rootLines = rootResult.stdout.trim().split(/\r?\n/u);
  const repositoryRoot = rootLines.length === 1 ? displayPath(rootLines[0]) : null;
  if (!repositoryRoot) return failure(call.id, 'Git 仓库根目录格式无法安全核验；worktree 清单未返回。', 'PROJECT_WORKTREE_ROOT_INVALID');

  const listResult = await run(LIST_COMMAND, 'list');
  if (!listResult) return failure(call.id, 'Git worktree 清单读取失败；未返回原始命令输出。', 'PROJECT_WORKTREE_LIST_FAILED');
  const parsed = parseWorktrees(listResult.stdout);
  const currentFound = parsed.entries.some((entry) => pathKey(entry.path) === pathKey(repositoryRoot));
  if (!currentFound) return failure(call.id, 'Git 清单未能确认当前项目对应的 worktree；未返回可能不完整的映射。', 'PROJECT_WORKTREE_CURRENT_NOT_FOUND');

  let externalIndex = 0;
  const visible = parsed.entries.slice(0, MAX_WORKTREES);
  const worktrees = visible.map((entry) => {
    const relative = relativeTo(repositoryRoot, entry.path);
    const external = relative === null || Boolean(relative && isSensitiveRelativePath(relative));
    if (external) externalIndex += 1;
    return projectEntry(entry, repositoryRoot, externalIndex);
  });
  const truncated = Boolean(listResult.outputTruncated) || parsed.entries.length > MAX_WORKTREES;
  const complete = !truncated && !parsed.malformed;
  const result: AgentProjectWorktreeInventoryResult = {
    ok: true,
    complete,
    truncated,
    worktrees,
    ...(!complete ? { message: 'Git worktree 输出有截断或格式异常；此清单不完整，不能据此回收任何工作区。' } : {}),
  };
  return { message: toolMessage(call.id, result), result };
}
