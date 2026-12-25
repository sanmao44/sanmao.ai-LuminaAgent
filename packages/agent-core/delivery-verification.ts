import { isSensitiveAgentProjectWorkspacePath } from '../contracts/project-terminal';
import type { AgentVerificationCheck, AgentVerificationGap, AgentVerificationScope, AgentVerificationSummary, AgentVerificationTarget } from '../contracts/agent-plan';
import { checkIdentity, commandCheck, inspection, matchesCheck, requestedChecks, testReportContradictsSuccess } from './project-verification';

export const verificationReasons: Record<AgentVerificationGap, string> = {
  retest: '原先失败的验证命令尚未复测通过',
  project_check: '项目缺少与验收要求对应的成功检查，或上次检查后又有修改',
  readback: '已执行写入，但尚未读回并核对同一目标的结果',
  unconfirmed: '工具回执缺失、冲突或无法确认，不能安全重试',
  image_review: '图片自检发现问题，已保留候选稿',
  html_runtime: 'HTML 运行或动画效果尚未确认',
  visual_review: '尚未取得画面与创作要求相符的证据',
  search_incomplete: '联网搜索未取得符合要求的可核验来源',
  tool_incomplete: '工具执行或后续检查没有完成',
  desktop_incomplete: '桌面操作尚未全部执行并核验',
  browser_incomplete: '浏览器操作尚未全部执行并核验',
  files_incomplete: '尚未核验全部所需文件',
};

export type VerifiedProjectDownloadReceipt = { path: string; sizeBytes: number; sha256: string };

export type VerifiedProjectFileOperationReceipt = { operation: 'create' | 'edit'; path: string };

function safeProjectRelativeFilePath(value: unknown) {
  if (typeof value !== 'string' || value.length > 1_024) return undefined;
  const normalized = value.replace(/\\/gu, '/').replace(/^(?:\.\/)+/u, '');
  if (!normalized || normalized.startsWith('/') || /^[a-z]:/iu.test(normalized)
    || /[\u0000-\u001f\u007f]/u.test(normalized)
    || normalized.split('/').some((part) => !part || part === '.' || part === '..')
    || isSensitiveAgentProjectWorkspacePath(normalized)) return undefined;
  return normalized;
}

/** A standalone native project write can settle from its readback-verified receipt. */
export function verifiedProjectFileOperationReceipt(
  request: unknown,
  result: unknown,
): VerifiedProjectFileOperationReceipt | undefined {
  const args = request && typeof request === 'object' && !Array.isArray(request) ? request as Record<string, unknown> : undefined;
  const receipt = result && typeof result === 'object' && !Array.isArray(result) ? result as Record<string, unknown> : undefined;
  if (!args || !receipt || (args.operation !== 'create' && args.operation !== 'edit')
    || receipt.ok !== true || receipt.verified !== true || receipt.operation !== args.operation) return;
  const requestedPath = safeProjectRelativeFilePath(args.path);
  const savedPath = safeProjectRelativeFilePath(receipt.path);
  if (!requestedPath || !savedPath || requestedPath !== savedPath) return;
  return { operation: args.operation, path: savedPath };
}

/** A download can settle without another model call only from its exact, verified project-tool receipt. */
export function verifiedProjectDownloadReceipt(
  request: unknown,
  result: unknown,
  expectedUrl: string,
): VerifiedProjectDownloadReceipt | undefined {
  const args = request && typeof request === 'object' && !Array.isArray(request) ? request as Record<string, unknown> : undefined;
  const receipt = result && typeof result === 'object' && !Array.isArray(result) ? result as Record<string, unknown> : undefined;
  if (!args || !receipt || !expectedUrl || args.operation !== 'download' || args.url !== expectedUrl
    || receipt.ok !== true || receipt.operation !== 'download' || receipt.verified !== true
    || typeof receipt.path !== 'string' || typeof receipt.sizeBytes !== 'number' || !Number.isSafeInteger(receipt.sizeBytes)
    || receipt.sizeBytes < 0 || typeof receipt.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(receipt.sha256)) return;
  const path = receipt.path.split(String.fromCharCode(92)).join('/');
  if (!path || path.length > 1_024 || path.startsWith('/') || /^[a-z]:/iu.test(path)
    || Array.from(path).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
    || path.split('/').some((part) => !part || part === '.' || part === '..')) return;
  return { path, sizeBytes: receipt.sizeBytes, sha256: receipt.sha256 };
}
type Fields = Record<string, unknown>;
function parse(value: unknown): Fields {
  try {
    const parsed: unknown = JSON.parse(String(value));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Fields;
  } catch { /* A malformed receipt cannot prove a postcondition. */ }
  return {};
}

function targetKey(tool: AgentVerificationTarget, args: Fields, result: Fields) {
  if (tool.filesystem) {
    const path = args.path;
    return typeof path === 'string' && path.trim() ? JSON.stringify([tool.serverId, 'path', path.replace(/\\/gu, '/')]) : '';
  }
  const resource = tool.operation.replace(/^(?:create|update|edit|set|write|read|get|fetch)_/iu, '');
  if (!resource || ['owner', 'repo', 'project'].some((field) => args[field] !== undefined
    && result[field] !== undefined && result[field] !== args[field])) return '';
  for (const key of ['issue_number', 'pull_number', 'record_id', 'document_id', 'item_id', 'id', 'url', 'path']) {
    const id = args[key] ?? result[key];
    if (typeof id === 'number' || (typeof id === 'string' && id.trim())) {
      const actual = result[key] ?? (key.endsWith('_number') ? result.number : undefined);
      if ((tool.readOnly || actual !== undefined) && actual !== id) return '';
      return JSON.stringify([tool.serverId, resource, args.owner, args.repo, args.project, key, id]);
    }
  }
  return '';
}

type Proof = ({ kind: 'text'; digest: string } | { kind: 'directory' } | { kind: 'fields'; values: Fields })
  & { target?: { serverId: string; path: string }; attempted?: boolean };
function writeProof(tool: AgentVerificationTarget, args: Fields, digest: (text: string) => string): Proof | undefined {
  if (tool.filesystem) {
    if (tool.operation === 'create_directory') return { kind: 'directory' };
    if (tool.operation === 'write_file' && typeof args.content === 'string') return { kind: 'text', digest: digest(args.content) };
    return;
  }
  // An arbitrary GET, a status string or a still-existing deleted object proves nothing.
  if (!/^(?:create|update|edit|set|write)_/iu.test(tool.operation)) return;
  const fields = Object.entries(args).filter(([key]) => !['owner', 'repo', 'project', 'issue_number', 'pull_number', 'record_id', 'document_id', 'item_id', 'id', 'url', 'path'].includes(key));
  if (fields.length && fields.every(([key, value]) => ['name', 'title', 'body', 'content', 'text', 'state', 'status', 'description', 'value'].includes(key)
    && ['string', 'number', 'boolean'].includes(typeof value))) return { kind: 'fields', values: Object.fromEntries(fields) };
}

/** Per-run obligations. Only receipts from the authorized Tool Runtime can discharge them. */
export function createDeliveryVerification(scope: AgentVerificationScope | undefined, digest: (text: string) => string) {
  const tools = new Map(scope?.tools.map((tool) => [tool.name, tool]));
  const required = requestedChecks(scope);
  const criteriaRequirementIndexes = scope?.projectWork && Number.isSafeInteger(scope.plan.revision)
    ? scope.plan.acceptanceCriteria.slice(0, 12).map((criterion) => {
      const described = requestedChecks({ ...scope, plan: { ...scope.plan, objective: '', acceptanceCriteria: [criterion] } })
        .filter((item) => item.command || item.kind !== 'verify');
      return [...new Set(described.flatMap((item) => required.flatMap((requirement, index) => {
        const sameCheck = item.command ? requirement.command === item.command : requirement.kind === item.kind;
        return sameCheck ? [index] : [];
      })))];
    })
    : [];
  const requirementOwners = new Map<number, number>();
  for (const indexes of criteriaRequirementIndexes) {
    for (const index of new Set(indexes)) requirementOwners.set(index, (requirementOwners.get(index) || 0) + 1);
  }
  const passed = new Set<typeof required[number]>();
  const remaining = () => required.filter((item) => !passed.has(item));
  const pending = new Map<string, Proof>();
  let unconfirmed = false;
  let verifiedReadbacks = 0;
  let lastPromptAt = -1;
  const maxPrompts = Math.max(2, required.length + 1);
  let prompts = 0;
  let evidence = 0;
  let projectMutationVersion = 0;
  const gap = (retest: boolean): AgentVerificationGap | undefined => {
    if (unconfirmed) return 'unconfirmed';
    if (retest) return 'retest';
    if (pending.size) return 'readback';
    if (remaining().length) return 'project_check';
  };
  return {
    gap,
    /** A task may bypass optional prose only after at least one requested check has passed. */
    completion(retest: boolean) {
      return {
        complete: required.length > 0 && !gap(retest),
        passedChecks: required.length - remaining().length,
        totalChecks: required.length,
      };
    },
    /** A native project writer is outside the MCP target map but still invalidates earlier checks. */
    invalidate() { passed.clear(); },
    /** Allow exactly one automatic observation per acknowledged local mutation. */
    takeReadbacks(allowed: ReadonlySet<string>, limit: number) {
      const reads: { name: string; path: string }[] = [];
      for (const proof of pending.values()) {
        if (reads.length >= limit) break;
        const target = proof.target;
        if (!target || proof.attempted || proof.kind === 'fields') continue;
        const operations = proof.kind === 'text' ? ['read_text_file', 'read_file'] : ['list_directory', 'list_directory_with_sizes'];
        for (const operation of operations) {
          const reader = [...tools.values()].find((tool) => tool.localReadback && tool.filesystem && tool.readOnly
            && tool.serverId === target.serverId && tool.operation === operation && allowed.has(tool.name));
          if (!reader) continue;
          proof.attempted = true;
          reads.push({ name: reader.name, path: target.path });
          break;
        }
      }
      return reads;
    },
    summary(openRetests: readonly unknown[]): AgentVerificationSummary | undefined {
      const failed = openRetests.map((args) => String(parse(args).command || ''));
      const categories = [...new Set(required.map(item => item.kind))];
      const missing = required.filter(item => !passed.has(item) || failed.some(command => matchesCheck(item, command))
        || (!item.command && item.kind === 'verify' && failed.length));
      const incomplete = new Set(missing.map(item => item.kind));
      const criteriaEvidence = criteriaRequirementIndexes.map((indexes, criterionIndex) => {
        const uniqueIndexes = [...new Set(indexes)];
        const ambiguous = uniqueIndexes.some((index) => (requirementOwners.get(index) || 0) > 1);
        if (!uniqueIndexes.length || ambiguous) return { criterionIndex, status: 'unlinked' as const, checks: [] };
        const requirements = uniqueIndexes.map((index) => required[index]);
        const checks = [...new Set(requirements.map((requirement) => requirement.kind))] as AgentVerificationCheck[];
        const verified = requirements.every((requirement) => passed.has(requirement)
          && !failed.some((command) => matchesCheck(requirement, command)));
        return { criterionIndex, status: verified ? 'passed' as const : 'pending' as const, checks };
      });
      if (!required.length && !pending.size && !verifiedReadbacks && !openRetests.length && !unconfirmed && !criteriaEvidence.length) return;
      return {
        ...(scope?.plan.revision ? { planRevision: scope.plan.revision } : {}),
        passed: categories.filter(kind => !incomplete.has(kind)), pending: categories.filter(kind => incomplete.has(kind)),
        ...(required.length > 1 ? { checks: { passed: required.length - missing.length, total: required.length } } : {}),
        verifiedReadbacks, pendingReadbacks: pending.size, pendingRetests: openRetests.length, unconfirmed,
        ...(criteriaEvidence.length ? { criteriaEvidence } : {}),
      };
    },
    isWrite(name: string) { return tools.get(name)?.readOnly === false; },
    projectMutationVersion() { return projectMutationVersion; },
    isTerminalMutation(rawArgs: unknown) {
      const command = String(parse(rawArgs).command || '').trim();
      return Boolean(command && !commandCheck(command) && !inspection(command));
    },
    canCheck(rawArgs: unknown, retest: boolean) {
      const command = String(parse(rawArgs).command || '').trim();
      const check = commandCheck(command);
      const explicit = required.some(item => Boolean(item.command && item.command === checkIdentity(command)));
      if (retest) return Boolean(check || inspection(command) || explicit);
      return Boolean(remaining().some(item => matchesCheck(item, command)) && (check || explicit));
    },
    observe(name: string, rawArgs: unknown, rawReceipt: unknown) {
      const tool = tools.get(name);
      const terminal = name === scope?.terminalName;
      if (!tool && !terminal) return;
      const args = parse(rawArgs);
      const receipt = parse(rawReceipt);
      const command = terminal ? String(args.command || '').trim() : '';
      const check = terminal ? commandCheck(command) : undefined;
      const explicit = terminal ? required.filter(item => Boolean(item.command && item.command === checkIdentity(command))) : [];
      // A failed command can leave partial changes. A failed check supersedes a previous pass.
      if (receipt.ok !== true || (terminal && (receipt.exitCode !== 0 || receipt.timedOut || receipt.cancelled || receipt.error))) {
        if (check) { for (const item of passed) if (matchesCheck(item, command)) passed.delete(item); }
        for (const item of explicit) passed.delete(item);
        if (!check && !explicit.length && (terminal ? !inspection(command) : Boolean(tool && !tool.readOnly))) passed.clear();
        if (receipt.ok !== false || (terminal && receipt.errorCode === 'PROJECT_TERMINAL_EXECUTION_UNCONFIRMED')) unconfirmed = true;
        return;
      }
      if (terminal) {
        if (!check && !inspection(command) && !receipt.observation) projectMutationVersion += 1;
        if (check) {
          for (const item of required) {
            if (!matchesCheck(item, command)) continue;
            if (testReportContradictsSuccess(receipt.observation)) passed.delete(item);
            else if (!passed.has(item)) { passed.add(item); evidence += 1; }
          }
        } else if (!inspection(command) && !explicit.length) passed.clear();
        for (const item of explicit) {
          if (testReportContradictsSuccess(receipt.observation)) passed.delete(item);
          else if (!passed.has(item)) { passed.add(item); evidence += 1; }
        }
        return;
      }
      if (!tool) return;
      const result = tool.filesystem ? {} : parse(receipt.content);
      const key = targetKey(tool, args, result);
      if (!tool.readOnly) {
        if (tool.filesystem && tool.operation === 'edit_file' && args.dryRun === true) return;
        if (tool.filesystem) projectMutationVersion += 1;
        passed.clear();
        if (tool.filesystem && tool.operation === 'move_file' && receipt.moveVerified === true) {
          const source = targetKey(tool, { path: args.source }, {});
          const destination = targetKey(tool, { path: args.destination }, {});
          if (!source || !destination || source === destination || pending.has(destination)) { unconfirmed = true; return; }
          const outstanding = pending.get(source);
          if (outstanding && typeof args.destination === 'string') {
            pending.delete(source);
            pending.set(destination, { ...outstanding, target: { serverId: tool.serverId, path: args.destination }, attempted: false });
          }
          return;
        }
        if (tool.filesystem && tool.operation === 'edit_file' && receipt.editVerified === true && key) {
          const previous = pending.get(key);
          // A verified edit can supersede a write only if the adapter saw exactly those bytes before editing.
          if (previous?.kind === 'text' && previous.digest === receipt.editBaseSha256) pending.delete(key);
          else if (previous) unconfirmed = true;
          verifiedReadbacks += 1;
          return;
        }
        const proof = writeProof(tool, args, digest);
        if (!key || !proof) { unconfirmed = true; return; }
        const previous = pending.get(key);
        if (previous?.kind === 'fields' && proof.kind === 'fields') proof.values = { ...previous.values, ...proof.values };
        if (tool.filesystem && typeof args.path === 'string') proof.target = { serverId: tool.serverId, path: args.path };
        pending.set(key, proof);
        return;
      }
      const expected = pending.get(key);
      if (!expected || receipt.fileTextEvidence === false) return;
      if (expected.kind === 'text') {
        if (!tool.filesystem || !['read_file', 'read_text_file'].includes(tool.operation)
          || ['head', 'tail', 'startLine', 'endLine', 'findText'].some((key) => key in args)) return;
        // The tool's display string is trimmed, redacted and bounded. It cannot attest the stored text.
        const actual = receipt.fileTextSha256;
        if (typeof actual !== 'string') return;
        expected.attempted = true;
        if (actual !== expected.digest) { evidence += 1; return; }
      } else if (expected.kind === 'directory') {
        if (!tool.filesystem || !['list_directory', 'list_directory_with_sizes'].includes(tool.operation)) return;
      } else if (tool.filesystem || !/^(?:read|get|fetch)_/iu.test(tool.operation)
        || !Object.entries(expected.values).every(([field, value]) => result[field] === value)) return;
      pending.delete(key);
      verifiedReadbacks += 1;
      evidence += 1;
    },
    prompt(reason: AgentVerificationGap) {
      if (reason === 'unconfirmed' || prompts >= maxPrompts || lastPromptAt === evidence) return false;
      lastPromptAt = evidence;
      prompts += 1;
      const missing = remaining().map(item => item.command ?? item.kind).join('、');
      const action = reason === 'retest' ? '只复测已定位、已修复的原失败检查，成功的诊断或修复命令不能代替复测。'
        : reason === 'readback' ? '使用同一服务已授权的只读工具，完整读取刚才写入的同一个文件或对象，逐项比较实际结果。'
          : `请通过项目沙箱补做未通过的检查（${missing}），核对退出状态和实际测试统计。零项通过、全部跳过或仍有失败都不能验收，先排查原因。`;
      return `验收未通过：${verificationReasons[reason]}。${action} 按原始目标和计划中的验收标准逐项核对，发现问题先修复再复测。不得重复已经成功的写入、提交或付费动作，不得扩大授权。若受阻请如实说明，不要宣称已完成。`;
    },
  };
}
