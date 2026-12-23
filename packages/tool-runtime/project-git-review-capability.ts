import type { AgentCommandReceipt, AgentCommandStep } from '../contracts/local-command';
import type { ChatMessage } from '../contracts/chat';
import {
  readAgentProjectWorkspaceSnapshot,
  type AgentProjectTerminalPort,
  type AgentProjectWorkspaceSnapshot,
} from '../contracts/project-terminal';
import type { ToolRuntimeCall } from './runtime';

export type ProjectGitReviewScope = 'agent-run' | 'project';

const STATUS_COMMAND = 'git --no-pager --no-optional-locks -c color.ui=false -c core.fsmonitor=false status --short --untracked-files=all --no-renames';
const STAGED_DIFF_COMMAND = 'git --no-pager --no-optional-locks -c color.ui=false -c core.fsmonitor=false diff --cached --no-ext-diff --no-textconv --no-color --no-renames --unified=3 --';
const WORKTREE_DIFF_COMMAND = 'git --no-pager --no-optional-locks -c color.ui=false -c core.fsmonitor=false diff --no-ext-diff --no-textconv --no-color --no-renames --unified=3 --';
const MAX_STATUS_FILES = 100;
const MAX_REVIEW_DIFF_CHARS = 24_000;
const PRIVATE_LINE = /(?:\bauthorization\b|\b(?:set-)?cookie\b|\bbearer\b|api[_ -]?key|(?:access|refresh|session)?[_ -]?token|password|passwd|secret|private[ _-]?key|credential|SANMAO_ADMIN|\.env\b|BEGIN .*PRIVATE KEY)/iu;
const TOKEN = /\b(?:sk-[\w-]{12,}|gh[pousr]_[\w]{12,}|github_pat_[\w]{12,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})\b/u;
const URL_CREDENTIALS = /\b(?:https?|ssh|git):\/\/[^/\s:@]+:[^/@\s]+@/iu;
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]/gu;

type GitStatusEntry = { code: string; path: string };

function toolMessage(callId: string | undefined, payload: unknown): ChatMessage {
  return { role: 'tool', tool_call_id: callId, content: JSON.stringify(payload) };
}

function normalizedRelativePath(value: string): string | null {
  const relative = value.replace(/\\/gu, '/');
  const segments = relative.split('/');
  if (!relative || relative.startsWith('/') || /^[A-Za-z]:/u.test(relative)
    || /[\u0000-\u001f\u007f"]/u.test(relative)
    || segments.some((segment) => !segment || segment === '.' || segment === '..')) return null;
  return relative;
}

function isSensitivePath(value: string): boolean {
  const segments = value.toLowerCase().split('/');
  const basename = segments.at(-1) || '';
  return segments.some((segment) => segment === '.data' || segment === '.aws' || segment === '.ssh'
      || /^\.env(?:\..*)?$/u.test(segment)
      || /(?:secret|credential|private[-_]?key|password|^token(?:s)?(?:[._-]|$))/u.test(segment))
    || ['.npmrc', '.pypirc', '.netrc'].includes(basename)
    || /\.(?:pem|key|p12|pfx|crt|cer|kdbx)$/u.test(basename);
}

function pathKey(value: string): string {
  const normalized = value.replace(/\\/gu, '/');
  return process.platform === 'win32' || process.platform === 'darwin' ? normalized.toLocaleLowerCase() : normalized;
}

function changedWorkspacePaths(
  baselineValue: AgentProjectWorkspaceSnapshot | null | undefined,
  currentValue: AgentProjectWorkspaceSnapshot | null | undefined,
): { paths: Set<string>; complete: boolean } | null {
  const baseline = readAgentProjectWorkspaceSnapshot(baselineValue);
  const current = readAgentProjectWorkspaceSnapshot(currentValue);
  if (!baseline || !current || baseline.directoryKey !== current.directoryKey) return null;
  const before = new Map(baseline.files.map((file) => [pathKey(file.path), file]));
  const after = new Map(current.files.map((file) => [pathKey(file.path), file]));
  const changed = new Set<string>();
  for (const [key, file] of after) {
    const previous = before.get(key);
    if (!previous || previous.digest !== file.digest || previous.size !== file.size) changed.add(key);
  }
  for (const key of before.keys()) if (!after.has(key)) changed.add(key);
  return { paths: changed, complete: baseline.complete && current.complete };
}

function parseStatus(output: string, allowedPaths?: ReadonlySet<string>) {
  const entries: GitStatusEntry[] = [];
  let omittedSensitivePaths = 0;
  let omittedUnsafePaths = 0;
  let truncated = false;
  for (const line of output.replace(/\r\n?/gu, '\n').split('\n')) {
    if (!line.trim()) continue;
    if (line.length < 4 || line[2] !== ' ') {
      omittedUnsafePaths += 1;
      continue;
    }
    const path = normalizedRelativePath(line.slice(3));
    if (!path) {
      omittedUnsafePaths += 1;
      continue;
    }
    if (allowedPaths && !allowedPaths.has(pathKey(path))) continue;
    if (isSensitivePath(path)) {
      omittedSensitivePaths += 1;
      continue;
    }
    if (entries.length >= MAX_STATUS_FILES) {
      truncated = true;
      continue;
    }
    entries.push({ code: line.slice(0, 2), path });
  }
  return { entries, omittedSensitivePaths, omittedUnsafePaths, truncated };
}

function diffPath(header: string): string | null {
  if (!header.startsWith('diff --git a/')) return null;
  const payload = header.slice('diff --git '.length);
  const boundary = payload.lastIndexOf(' b/');
  if (boundary < 0 || payload.includes('"')) return null;
  const oldPath = payload.slice(2, boundary);
  const newPath = payload.slice(boundary + 3);
  if (!oldPath || oldPath !== newPath) return null;
  return normalizedRelativePath(newPath);
}

function redactDiffLine(line: string): { text: string; hidden: boolean } {
  if (!PRIVATE_LINE.test(line) && !TOKEN.test(line) && !URL_CREDENTIALS.test(line)) return { text: line, hidden: false };
  const prefix = /^[ +\-]/u.test(line) ? line[0] : '';
  return { text: prefix + '[敏感行已隐藏]', hidden: true };
}

function safeDiff(output: string, allowedPaths: ReadonlySet<string>, remainingChars: number) {
  const clean = output.replace(ANSI, '').replace(/\r\n?/gu, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/gu, '');
  const blocks = clean.split(/(?=^diff --git )/mu).filter((block) => block.startsWith('diff --git '));
  const selected: string[] = [];
  let omittedSensitivePaths = 0;
  let omittedUnsafePaths = 0;
  let sensitiveLinesHidden = false;
  let truncated = false;
  for (const block of blocks) {
    const lines = block.split('\n');
    const path = diffPath(lines[0]);
    if (!path) {
      omittedUnsafePaths += 1;
      continue;
    }
    if (!allowedPaths.has(pathKey(path))) continue;
    if (isSensitivePath(path)) {
      omittedSensitivePaths += 1;
      continue;
    }
    const redacted = lines.map((line) => {
      const result = redactDiffLine(line);
      sensitiveLinesHidden ||= result.hidden;
      return result.text;
    }).join('\n').trimEnd();
    const separator = selected.length ? '\n\n' : '';
    if (selected.join('\n\n').length + separator.length + redacted.length > remainingChars) {
      truncated = true;
      break;
    }
    selected.push(redacted);
  }
  return {
    text: selected.join('\n\n'),
    omittedSensitivePaths,
    omittedUnsafePaths,
    sensitiveLinesHidden,
    truncated,
  };
}

function failure(callId: string | undefined, error: string, errorCode: string) {
  const result = { ok: false, error, errorCode };
  return { message: toolMessage(callId, result), result };
}

/** Inspect Git with fixed read-only sandbox commands and return only bounded project-scoped diffs. */
export async function executeProjectGitReviewCapability(input: {
  call: ToolRuntimeCall;
  signal: AbortSignal;
  port?: AgentProjectTerminalPort;
  directory?: string;
  scope: ProjectGitReviewScope;
  baseline?: AgentProjectWorkspaceSnapshot | null;
  onStep?: AgentCommandReceipt['onStep'];
}) {
  const { call, port, directory } = input;
  if (!port || !directory) return failure(call.id, '当前没有可用的已授权项目终端；Git 审查未执行。', 'PROJECT_GIT_REVIEW_UNAVAILABLE');
  const selection = port.validateDirectory(directory, port.listAuthorizedRoots());
  if (!selection.ok || selection.directory !== directory) {
    return failure(call.id, '当前项目授权已失效；Git 审查未执行。', 'PROJECT_PATH_REJECTED');
  }

  let allowedPaths: Set<string> | undefined;
  let snapshotCoverage: 'complete' | 'partial' = 'complete';
  if (input.scope === 'agent-run') {
    const baseline = readAgentProjectWorkspaceSnapshot(input.baseline);
    if (!baseline || !port.snapshotWorkspace) {
      return failure(call.id, '无法确认本轮开始时的工作区基线；为避免把其他改动混入审查，Git 差异未读取。', 'PROJECT_GIT_REVIEW_BASELINE_UNAVAILABLE');
    }
    let current: AgentProjectWorkspaceSnapshot | null = null;
    try {
      current = readAgentProjectWorkspaceSnapshot(await port.snapshotWorkspace(directory));
    } catch {
      current = null;
    }
    const changes = changedWorkspacePaths(baseline, current);
    if (!changes) return failure(call.id, '无法读取本轮工作区快照；为避免扩大审查范围，Git 差异未读取。', 'PROJECT_GIT_REVIEW_SNAPSHOT_UNAVAILABLE');
    allowedPaths = changes.paths;
    snapshotCoverage = changes.complete ? 'complete' : 'partial';
    if (!allowedPaths.size) {
      const result = {
        ok: true, scope: input.scope, reviewComplete: changes.complete,
        status: [], stagedDiff: '', workingDiff: '', untrackedFiles: [],
        message: changes.complete ? '与本轮开始时的快照相比，没有发现 Git 跟踪的项目文件变化。'
          : '本轮快照不完整，未发现可确认的 Git 文件变化；不能据此断言工作区完全没有变化。',
      };
      return { message: toolMessage(call.id, result), result };
    }
  }

  const run = async (command: string, suffix: string) => {
    const receipt: AgentCommandReceipt | undefined = input.onStep
      ? { id: 'git-review:' + String(call.id || 'call') + ':' + suffix, onStep: input.onStep }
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

  const statusResult = await run(STATUS_COMMAND, 'status');
  if (!statusResult) return failure(call.id, 'Git 状态读取失败；未读取或返回原始命令输出。', 'PROJECT_GIT_STATUS_FAILED');
  const statusOutput = statusResult.stdout + (statusResult.stderr ? '\n' + statusResult.stderr : '');
  const status = parseStatus(statusOutput, allowedPaths);
  if (statusResult.outputTruncated) status.truncated = true;
  const visiblePaths = new Set(status.entries.map((entry) => pathKey(entry.path)));
  if (!visiblePaths.size) {
    const result = {
      ok: true, scope: input.scope, coverage: snapshotCoverage, reviewComplete: !status.truncated
        && !status.omittedSensitivePaths && !status.omittedUnsafePaths && snapshotCoverage === 'complete',
      status: [], stagedDiff: '', workingDiff: '', untrackedFiles: [],
      omittedSensitivePaths: status.omittedSensitivePaths,
      omittedUnsafePaths: status.omittedUnsafePaths,
      truncated: status.truncated,
      message: status.omittedSensitivePaths
        ? '没有可显示的普通文件改动；敏感路径已隐藏。'
        : '所选审查范围内没有 Git 状态变化。',
    };
    return { message: toolMessage(call.id, result), result };
  }

  const stagedResult = await run(STAGED_DIFF_COMMAND, 'staged');
  if (!stagedResult) return failure(call.id, 'Git 暂存区差异读取失败；未读取或返回原始命令输出。', 'PROJECT_GIT_STAGED_DIFF_FAILED');
  const remainingAfterStaged = MAX_REVIEW_DIFF_CHARS;
  const staged = safeDiff(stagedResult.stdout, visiblePaths, remainingAfterStaged);
  const workingResult = await run(WORKTREE_DIFF_COMMAND, 'working');
  if (!workingResult) return failure(call.id, 'Git 工作区差异读取失败；未读取或返回原始命令输出。', 'PROJECT_GIT_WORKTREE_DIFF_FAILED');
  const working = safeDiff(workingResult.stdout, visiblePaths, Math.max(0, remainingAfterStaged - staged.text.length));
  const diffTruncated = staged.truncated || working.truncated || stagedResult.outputTruncated || workingResult.outputTruncated;
  const reviewComplete = !status.truncated && !diffTruncated && !status.omittedSensitivePaths
    && !status.omittedUnsafePaths && !staged.omittedSensitivePaths && !staged.omittedUnsafePaths
    && !working.omittedSensitivePaths && !working.omittedUnsafePaths && !staged.sensitiveLinesHidden
    && !working.sensitiveLinesHidden && snapshotCoverage === 'complete';
  const untrackedFiles = status.entries.filter((entry) => entry.code === '??').map((entry) => entry.path);
  const result = {
    ok: true,
    scope: input.scope,
    coverage: snapshotCoverage,
    reviewComplete,
    status: status.entries.map((entry) => entry.code + ' ' + entry.path),
    stagedDiff: staged.text,
    workingDiff: working.text,
    untrackedFiles,
    omittedSensitivePaths: status.omittedSensitivePaths + staged.omittedSensitivePaths + working.omittedSensitivePaths,
    omittedUnsafePaths: status.omittedUnsafePaths + staged.omittedUnsafePaths + working.omittedUnsafePaths,
    sensitiveLinesHidden: staged.sensitiveLinesHidden || working.sensitiveLinesHidden,
    truncated: status.truncated || diffTruncated,
    ...(reviewComplete ? {} : { message: '审查结果存在截断、隐藏项或不完整快照；不能据此宣称完整复核通过。' }),
  };
  return { message: toolMessage(call.id, result), result };
}
