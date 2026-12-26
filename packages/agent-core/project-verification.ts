import type { AgentVerificationCheck as Check, AgentVerificationScope } from '../contracts/agent-plan';
import type { ProjectTerminalObservation } from '../contracts/project-terminal';

const checks: Record<Exclude<Check, 'verify'>, RegExp> = {
  test: /(?:运行|跑|执行|单元|集成|回归|自动化|通过)(?:一下|全部|所有|项目|单元)?测试|测试(?:通过|代码|程序|功能|项目)|(?:^|[，、。\s])测试(?:$|[，、。\s])|\b(?:test|tests|pytest|vitest|jest)\b/iu,
  build: /构建|编译|\bbuild\b/iu,
  typecheck: /类型检查|\btype-?check\b|\btsc\b/iu,
  lint: /\b(?:eslint|lint)\b/iu,
};

/** Recognize actual check invocations, not diagnostic output containing a command name. */
export function commandCheck(command: string): Check | undefined {
  if (!command || /[;&|<>`\r\n]|\$\(|(?:^|\s)(?:--help|--version|--if-present|--listTests|--list|--collect-only|--dry-run|--showConfig|--passWithNoTests|-h|-v)(?:\s|$|=)/iu.test(command)) return;
  const cli = command.trim().replace(/^(?:npx(?:\.cmd)?|pnpm exec)\s+/iu, '')
    .replace(/^(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?\s+(?:run\s+)?/iu, '');
  if (/^(?:test(?:[:.][\w-]+)*|vitest|jest|pytest|mocha|node(?:\.exe)?\s+--test|python(?:3)?\s+-m\s+pytest|(?:go|cargo|dotnet)\s+test)(?:\s|$)/iu.test(cli)
    && !/^test(?:\s|$)/iu.test(command)) return 'test';
  if (/^(?:build(?:[:.][\w-]+)*|(?:go|cargo|dotnet|vite|next)\s+build)(?:\s|$)/iu.test(cli)) return 'build';
  if (/^(?:(?:typecheck|type-check)(?:[:.][\w-]+)*|tsc)(?:\s|$)/iu.test(cli)) return 'typecheck';
  if (/^(?:lint(?:[:.][\w-]+)*|eslint)(?:\s|$)/iu.test(cli) && !/--fix\b/u.test(cli)) return 'lint';
  if (/^(?:(?:check|verify|validate)(?:[:.][\w-]+)*|node(?:\.exe)?\s+(?:[.\w/-]+\/)?(?:check|verify|validate)\.[cm]?js|node\s+--check|git\s+diff\s+--check)(?:\s|$)/iu.test(cli)) return 'verify';
}

export function inspection(command: string) {
  if (/^(?:node|npm|pnpm|yarn|bun|python3?|git|cargo|tsc)(?:\.cmd|\.exe)? --version$/iu.test(command)) return true;
  return !/[;&|<>`\r\n]|\$\(|--output\b/iu.test(command)
    && /^(?:get-(?:command|childitem|content|item)|ls|cat|rg|grep|egrep|fgrep|findstr|where\.exe|git\s+(?:grep|status|diff|log|show))(?:\s|$)/iu.test(command);
}

/** Common read-only search CLIs use exit code 1 for a completed search with no matches. */
export function isExpectedReadOnlySearchMiss(command: string, exitCode: unknown) {
  if (exitCode !== 1 || commandCheck(command) || !inspection(command)) return false;
  const executable = /^(?:"([^"]+)"|'([^']+)'|([^\s]+))/u.exec(command.trim());
  const basename = (executable?.[1] || executable?.[2] || executable?.[3] || '').split(/[\\/]/u).at(-1)?.replace(/\.exe$/iu, '');
  const search = basename?.toLowerCase();
  return search === 'rg' || search === 'grep' || search === 'egrep' || search === 'fgrep' || search === 'findstr'
    || (search === 'git' && /^git(?:\.exe)?\s+grep(?:\s|$)/iu.test(command.trim()));
}

type Requirement = { kind: Check; command?: string };
const named = /\b(?:(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?[ \t]+(?:run[ \t]+)?(?:test|build|type-?check|lint|check|verify|validate)(?:[:.][\w-]+)*|node(?:\.exe)?[ \t]+--test(?:[ \t]+[\w./\\-]+\.[cm]?[jt]sx?)?)(?![\w:-]|\.[\w-])/giu;
const negated = /(?:不要|不用|无需|禁止|跳过|别|不必|暂不|\b(?:skip|do not|don't|never)\b)\s*(?:运行|执行|进行|跑|run|execute)?\s*[`"'“]?$/iu;

/** Normalize wrappers and equivalent script spelling, retaining runner, case, arguments and path. */
export function checkIdentity(command: string) {
  return command.trim().replace(/[ \t]+/gu, ' ')
    .replace(/^(node|npm|pnpm|yarn|bun)(?:\.cmd|\.exe)? /iu, (_, name: string) => name.toLowerCase() + ' ')
    .replace(/^(node) ((?:\.[\\/])?[\w-]+(?:[\\/][\w.-]+)*\.[cm]?js)$/iu, (_, runner: string, script: string) => `${runner} ${script.replace(/\\/gu, '/')}`)
    .replace(/^(python(?:3(?:\.\d+)?)?)(?:\.exe)? /iu, (_, runner: string) => runner.toLowerCase() + ' ')
    .replace(/^(python(?:3(?:\.\d+)?)?) ((?:\.[\\/])?[\w-][\w.-]*(?:[\\/][\w-][\w.-]*)*\.py)$/iu,
      (_, runner: string, script: string) => `${runner} ${script.replace(/\\/gu, '/')}`)
    .replace(/^(npm|pnpm|yarn|bun) (?:run )?((?:test|build|type-?check|lint|check|verify|validate)(?:[:.][\w-]+)*)(?= |$)/u, '$1 run $2');
}

function pythonScriptCommand(input: string): string | undefined {
  const match = /^(python(?:3(?:\.\d+)?)?)(?:\.exe)?[ \t]+((?:\.[\\/])?[\w-][\w.-]*(?:[\\/][\w-][\w.-]*)*\.py)$/iu.exec(input);
  if (!match || match[2].split(/[\\/]/u).some((part) => part === '..')) return;
  return checkIdentity(`${match[1].toLowerCase()} ${match[2]}`);
}

function isPythonDependencyRecoverySuffix(input: string): boolean {
  return /^(?:(?:若|如果)\s*)?缺(?:少)?(?:Python\s*)?(?:依赖|模块|包)时(?:就)?按项目哈希锁(?:安装|恢复)(?:依赖)?后(?:再)?(?:复测|重新运行|重跑)(?:原命令)?[。.]?$/iu.test(input.trim());
}

// Only the complete, current user turn can supply an executable list. Keep this grammar
// smaller than the evidence matcher. Never splice an arbitrary substring into a shell.
export function directProjectChecks(input: string): string[] | undefined {
  if (!input || input.length > 600 || /[\r\n]/u.test(input)) return;
  const text = input.trim().replace(/[。！.!]$/u, '').trim();
  const lead = /^(?:(?:请\s*)?(?:帮我\s*)?(?:在(?:当前|本|这个)项目(?:目录)?(?:里|中|内)?\s*)?(?:(?:用|使用|通过)受控(?:终端|命令执行器|\s*shell)\s*)?(?:依次|分别|按顺序|先)?(?:运行|执行|跑)(?:一下)?\s*|(?:please\s+)?(?:run|execute)\s+)/iu;
  const leadMatch = lead.exec(text);
  if (!leadMatch) return;
  const remainder = text.slice(leadMatch[0].length);
  const recoverySuffix = /[；;]/u.exec(remainder);
  if (recoverySuffix) {
    const candidate = remainder.slice(0, recoverySuffix.index).trim().replace(/^`([^`]+)`$/u, '$1');
    const command = pythonScriptCommand(candidate);
    const suffix = remainder.slice(recoverySuffix.index + recoverySuffix[0].length);
    return command && isPythonDependencyRecoverySuffix(suffix) ? [command] : undefined;
  }
  const parts = text.replace(lead, '').split(/\s*(?:[、，,]\s*(?:(?:然后|再|并|接着|and\b|then\b)\s*)?|以及|并且|然后|接着|和|并|再|\band\b|\bthen\b)\s*(?:(?:运行|执行|跑|run\b|execute\b)\s*)?/iu);
  if (parts.length > 8) return;
  const commands = new Map<string, string>();
  for (const part of parts) {
    const literal = part.trim().replace(/^`([^`]+)`$/u, '$1');
    const script = /^(npm|pnpm|yarn|bun)\s+(?:run\s+(test(?::unit|:e2e)?|lint|build|typecheck|type-check|check|verify|validate)|(test))$/u.exec(literal);
    const file = /^node\s+--test(?:\s+((?:\w[\w-]*\/)*\w[\w-]*(?:\.[\w-]+)*\.[cm]?js))?$/u.exec(literal);
    const command = script ? `${script[1]} ${script[2] ? 'run ' + script[2] : 'test'}`
      : file ? 'node --test' + (file[1] ? ' ' + file[1] : '') : pythonScriptCommand(literal);
    if (!command || commands.has(checkIdentity(command))) return;
    commands.set(checkIdentity(command), command);
  }
  return [...commands.values()];
}

/**
 * Read one command that the current user explicitly asked to run as a
 * project check. A free-form command is accepted only after an imperative
 * run/execute phrase in the current turn. It is never synthesized from
 * model output and never permits shell operators or parent-directory escape.
 */
export function explicitProjectCheck(input: string): string | undefined {
  if (!input || input.length > 600 || /[\r\n]/u.test(input)) return;
  const text = input.trim().replace(/[。！.!]$/u, '').trim();
  const lead = /^(?:(?:请\s*)?(?:帮我\s*)?(?:在(?:当前|本|这个)项目(?:目录)?(?:里|中|内)?\s*)?(?:(?:用|使用|通过)(?:受控(?:终端|命令执行器|\s*shell)|命令行|终端|shell)\s*)?(?:运行|执行|跑)(?:一下)?\s+)/iu;
  const match = lead.exec(text);
  if (!match) return;
  // A semicolon starts a follow-up instruction such as “若失败则修复…”.
  const candidate = text.slice(match[0].length)
    .split(/[；;]|，(?=(?:若|如果|失败|然后|再|并|接着))/u, 1)[0]
    .trim().replace(/^`([^`]+)`$/u, '$1');
  if (!candidate || /[;&|<>`\r\n]|\$\(/u.test(candidate)) return;
  const script = /^(npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?\s+(?:run\s+)?(test(?::[\w-]+)?|build(?::[\w-]+)?|type-?check(?::[\w-]+)?|lint(?::[\w-]+)?|check(?::[\w-]+)?|verify(?::[\w-]+)?|validate(?::[\w-]+)?)$/iu.exec(candidate);
  if (script) return `${script[1].toLowerCase()} run ${script[2]}`.replace(/\btype-check\b/iu, 'typecheck');
  const node = /^node(?:\.exe)?\s+((?:\.[\\/])?[\w-]+(?:[\\/][\w.-]+)*)\.([cm]?js)$/iu.exec(candidate);
  if (node) {
    if (node[1].split(/[\\/]/u).some(part => part === '..')) return;
    return `node ${node[1]}.${node[2].toLowerCase()}`.replace(/\\/gu, '/');
  }
  return pythonScriptCommand(candidate);
}

/** Continue only an uninterrupted prefix of successful receipts, never replay a failed/missing one. */
export function nextProjectCheck(commands: readonly string[], receipts: readonly { command: string; exitCode: number; tests?: unknown }[]) {
  if (receipts.length > commands.length || receipts.some((receipt, index) => receipt.exitCode !== 0
    || receipt.command !== commands[index] || testReportContradictsSuccess(receipt))) return;
  return commands[receipts.length];
}

/** Requirements describe evidence only. Free-form criteria cannot grant permission to execute commands. */
export function requestedChecks(scope?: AgentVerificationScope): Requirement[] {
  if (!scope?.projectWork) return [];
  const result: Requirement[] = [];
  const explicit = new Set<string>();
  const goal = [scope.plan.objective, ...scope.plan.acceptanceCriteria].join('\n');
  const direct = explicitProjectCheck(scope.plan.objective);
  if (direct) {
    result.push({ kind: 'verify', command: checkIdentity(direct) });
    explicit.add(checkIdentity(direct));
  }
  const skipped = /(?:不要|不用|无需|禁止|跳过|别|不必|暂不)\s*(?:运行|执行|进行|跑)?\s*(?:测试|验证|构建|编译|检查|类型检查|lint)|\b(?:skip|do not run|don't run) (?:tests?|checks?|build|typecheck|lint)\b/giu;
  let excluded = false;
  const active = goal.replace(named, (text: string, offset: number) => {
    const before = goal.slice(Math.max(0, offset - 60), offset);
    if (negated.test(before)) { excluded = true; return ' '; }
    const command = checkIdentity(text);
    const kind = commandCheck(command);
    if (kind && !explicit.has(command)) {
      result.push({ kind, command });
      explicit.add(command);
    }
    return ' ';
  }).replace(skipped, () => { excluded = true; return ' '; });
  for (const [kind, pattern] of Object.entries(checks)) {
    if (pattern.test(active) && !result.some(item => item.kind === kind)) result.push({ kind: kind as Check });
  }
  const codeWork = /(?:修复|重构|实现|开发|编程)|(?:修改|编辑|优化|更新|变更|写|编写).{0,30}(?:代码|源码|功能|模块|接口|bug|缺陷)|(?:验证|检查).{0,20}(?:程序|功能|模块|工具|应用|bug|修复结果)|\b(?:fix|refactor|implement|develop|modify|update)\b|\b(?:write|edit|verify|check)\s+(?:the\s+)?(?:feature|module|application|bug|fix)\b/iu;
  if (!result.length && !excluded && codeWork.test(goal)) result.push({ kind: 'verify' });
  return result;
}

/**
 * Select only known project check scripts from the sandbox's filtered observation.
 * Script bodies and arbitrary package.json keys never become shell text.
 */
export function discoveredProjectCheckCommands(scope: AgentVerificationScope | undefined, observation: ProjectTerminalObservation | undefined) {
  if (!scope?.projectWork || !observation || !observation.markers?.includes('package.json')) return [];

  const packageManagers = [
    ['npm', ['package-lock.json', 'npm-shrinkwrap.json']],
    ['pnpm', ['pnpm-lock.yaml']],
    ['yarn', ['yarn.lock']],
    ['bun', ['bun.lock', 'bun.lockb']],
  ] as const;
  const detected = packageManagers.flatMap(([manager, files]) => files.some(file => observation.markers?.includes(file)) ? [manager] : []);
  if (detected.length > 1) return [];
  const manager = detected[0] || 'npm';
  const knownScripts = new Set(['test', 'test:unit', 'test:e2e', 'check', 'verify', 'validate', 'typecheck', 'type-check', 'lint', 'build']);
  const available = new Set((observation.scripts || []).filter(script => knownScripts.has(script)));
  const candidates: Record<Check, readonly string[]> = {
    verify: ['check', 'verify', 'validate', 'test', 'test:unit', 'typecheck', 'type-check', 'lint', 'build'],
    test: ['test', 'test:unit', 'test:e2e'],
    build: ['build'],
    typecheck: ['typecheck', 'type-check'],
    lint: ['lint'],
  };
  const commands = new Set<string>();
  for (const requirement of requestedChecks(scope)) {
    if (requirement.command) {
      const exact = /^(npm|pnpm|yarn|bun) run (test(?::[\w-]+)?|build(?::[\w-]+)?|type-?check(?::[\w-]+)?|lint(?::[\w-]+)?|check(?::[\w-]+)?|verify(?::[\w-]+)?|validate(?::[\w-]+)?)$/iu.exec(requirement.command);
      if (exact && exact[1].toLowerCase() === manager && available.has(exact[2])) commands.add(`${manager} run ${exact[2]}`);
      continue;
    }
    const script = candidates[requirement.kind].find(name => available.has(name));
    if (script) commands.add(`${manager} run ${script}`);
  }
  return [...commands];
}

export function matchesCheck(item: Requirement, command: string) {
  if (item.command) return item.command === checkIdentity(command);
  const kind = commandCheck(command);
  return Boolean(kind && (item.kind === 'verify' || item.kind === kind));
}

/** Missing statistics carry no additional evidence. A complete, contradictory report vetoes exit code zero. */
export function testReportContradictsSuccess(observation: unknown) {
  if (!observation || typeof observation !== 'object' || !('tests' in observation) || observation.tests === undefined) return false;
  const report = observation.tests;
  if (!report || typeof report !== 'object' || !('passed' in report) || !('failed' in report) || !('total' in report)) return true;
  const { passed, total, failed } = report;
  return typeof passed !== 'number' || !Number.isSafeInteger(passed) || passed <= 0 || failed !== 0
    || typeof total !== 'number' || !Number.isSafeInteger(total) || total < passed;
}
