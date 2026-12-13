import type { AgentVerificationCheck as Check, AgentVerificationGap, AgentVerificationScope, AgentVerificationSummary, AgentVerificationTarget } from '../contracts/agent-plan';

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

const checks: Record<Exclude<Check, 'verify'>, RegExp> = {
  test: /(?:运行|跑|执行|单元|集成|回归|自动化|通过)(?:一下|全部|所有|项目|单元)?测试|测试(?:通过|代码|程序|功能|项目)|(?:^|[，、。\s])测试(?:$|[，、。\s])|\b(?:test|tests|pytest|vitest|jest)\b/iu,
  build: /构建|编译|\bbuild\b/iu,
  typecheck: /类型检查|\btype-?check\b|\btsc\b/iu,
  lint: /\b(?:eslint|lint)\b/iu,
};

function requestedChecks(scope?: AgentVerificationScope) {
  const result = new Set<Check>();
  if (!scope?.projectWork) return result;
  const goal = [scope.plan.objective, ...scope.plan.acceptanceCriteria].join('\n');
  // A skipped test must not also cancel an explicitly requested build, or vice versa.
  const skipped = /(?:不要|不用|无需|禁止|跳过|别)\s*(?:运行|执行|进行|跑)?\s*(?:测试|验证|构建|编译|检查|类型检查|lint)|\b(?:skip|do not run|don't run) (?:tests?|checks?|build|typecheck|lint)\b/giu;
  const active = goal.replace(skipped, '');
  for (const [kind, pattern] of Object.entries(checks)) if (pattern.test(active)) result.add(kind as Check);
  if (!result.size && goal === active && /修复|修改|重构|写入|编写|编辑|新增|实现|验证|\b(?:fix|refactor|implement|modify|verify)\b/iu.test(goal)) result.add('verify');
  return result;
}

/** Recognize actual check invocations, not diagnostic output containing a command name. */
export function commandCheck(command: string): Check | undefined {
  if (!command || /[;&|<>`\r\n]|\$\(|(?:^|\s)(?:--help|--version|--if-present|--listTests|--list|--collect-only|--dry-run|--showConfig|--passWithNoTests|-h|-v)(?:\s|$|=)/iu.test(command)) return;
  const cli = command.trim().replace(/^(?:npx(?:\.cmd)?|pnpm exec)\s+/iu, '')
    .replace(/^(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?\s+(?:run\s+)?/iu, '');
  if (/^(?:test(?:[:.][\w-]+)?|vitest|jest|pytest|mocha|node(?:\.exe)?\s+--test|python(?:3)?\s+-m\s+pytest|(?:go|cargo|dotnet)\s+test)(?:\s|$)/iu.test(cli)
    && !/^test(?:\s|$)/iu.test(command)) return 'test';
  if (/^(?:build(?::[\w-]+)?|(?:go|cargo|dotnet|vite|next)\s+build)(?:\s|$)/iu.test(cli)) return 'build';
  if (/^(?:typecheck|tsc|type-check)(?:\s|$)/iu.test(cli)) return 'typecheck';
  if (/^(?:lint|eslint)(?:\s|$)/iu.test(cli) && !/--fix\b/u.test(cli)) return 'lint';
  if (/^(?:check|verify|validate|node(?:\.exe)?\s+(?:[.\w/-]+\/)?(?:check|verify|validate)\.[cm]?js|node\s+--check|git\s+diff\s+--check)(?:\s|$)/iu.test(cli)) return 'verify';
}

export function inspection(command: string) {
  if (/^(?:node|npm|pnpm|yarn|bun|python3?|git|cargo|tsc)(?:\.cmd|\.exe)? --version$/iu.test(command)) return true;
  return !/[;&|<>`\r\n]|\$\(|--output\b/iu.test(command)
    && /^(?:get-(?:command|childitem|content|item)|ls|cat|rg|where\.exe|git\s+(?:status|diff|log|show))(?:\s|$)/iu.test(command);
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
  const passed = new Set<Check>();
  const pending = new Map<string, Proof>();
  let unconfirmed = false;
  let verifiedReadbacks = 0;
  let lastPromptAt = -1;
  const maxPrompts = Math.max(2, required.size + 1);
  let prompts = 0;
  let evidence = 0;
  const gap = (retest: boolean): AgentVerificationGap | undefined => {
    if (unconfirmed) return 'unconfirmed';
    if (retest) return 'retest';
    if (pending.size) return 'readback';
    if ([...required].some((check) => !passed.has(check))) return 'project_check';
  };
  return {
    gap,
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
      if (!required.size && !pending.size && !verifiedReadbacks && !openRetests.length && !unconfirmed) return;
      const failed = new Set(openRetests.map((args) => commandCheck(String(parse(args).command || ''))));
      const confirmed = (check: Check) => passed.has(check) && !failed.has(check) && !(check === 'verify' && openRetests.length);
      return {
        passed: [...required].filter(confirmed), pending: [...required].filter((check) => !confirmed(check)),
        verifiedReadbacks, pendingReadbacks: pending.size, pendingRetests: openRetests.length, unconfirmed,
      };
    },
    isWrite(name: string) { return tools.get(name)?.readOnly === false; },
    isTerminalMutation(rawArgs: unknown) {
      const command = String(parse(rawArgs).command || '').trim();
      return Boolean(command && !commandCheck(command) && !inspection(command));
    },
    canCheck(rawArgs: unknown, retest: boolean) {
      const command = String(parse(rawArgs).command || '').trim();
      const check = commandCheck(command);
      if (retest) return Boolean(check || inspection(command));
      return Boolean(check && ((required.has(check) && !passed.has(check)) || (required.has('verify') && !passed.has('verify'))));
    },
    observe(name: string, rawArgs: unknown, rawReceipt: unknown) {
      const tool = tools.get(name);
      const terminal = name === scope?.terminalName;
      if (!tool && !terminal) return;
      const args = parse(rawArgs);
      const receipt = parse(rawReceipt);
      const command = terminal ? String(args.command || '').trim() : '';
      const check = terminal ? commandCheck(command) : undefined;
      // A failed command can leave partial changes. A failed check supersedes a previous pass.
      if (receipt.ok !== true || (terminal && receipt.exitCode !== 0)) {
        if (check) { passed.delete(check); passed.delete('verify'); }
        else if (terminal ? !inspection(command) : tool && !tool.readOnly) passed.clear();
        if (receipt.ok !== false) unconfirmed = true;
        return;
      }
      if (terminal) {
        if (check) {
          if (!passed.has(check)) evidence += 1;
          passed.add(check);
          passed.add('verify');
        } else if (!inspection(command)) passed.clear();
        return;
      }
      if (!tool) return;
      const result = tool.filesystem ? {} : parse(receipt.content);
      const key = targetKey(tool, args, result);
      if (!tool.readOnly) {
        if (tool.filesystem && tool.operation === 'edit_file' && args.dryRun === true) return;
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
      const remaining = [...required].filter((item) => !passed.has(item)).join('、');
      const action = reason === 'retest' ? '只复测已定位、已修复的原失败检查，成功的诊断或修复命令不能代替复测。'
        : reason === 'readback' ? '使用同一服务已授权的只读工具，完整读取刚才写入的同一个文件或对象，逐项比较实际结果。'
          : `请通过项目沙箱执行与任务对应的最小检查（${remaining}），查看真实退出状态。`;
      return `验收未通过：${verificationReasons[reason]}。${action} 按原始目标和计划中的验收标准逐项核对，发现问题先修复再复测。不得重复已经成功的写入、提交或付费动作，不得扩大授权。若受阻请如实说明，不要宣称已完成。`;
    },
  };
}
