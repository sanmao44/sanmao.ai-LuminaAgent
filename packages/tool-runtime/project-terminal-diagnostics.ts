import type { AgentCommandStep } from '../contracts/local-command';
import type { AgentProjectDependencyRuntime, AgentProjectFailureKind, AgentProjectRepairTarget } from '../contracts/project-terminal';
import { projectObservation } from './project-observation';

const CONTROL_SGR = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const PRIVATE_LINE = /(?:\bauthorization\b|\b(?:set-)?cookie\b|\bbearer\b|api[_ -]?key|(?:access|refresh|session)?[_ -]?token|password|passwd|secret|private[ _-]?key|credential|SANMAO_ADMIN|\.env\b|BEGIN .*PRIVATE KEY)/iu;
const TOKEN = /\b(?:sk-[\w-]{12,}|gh[pousr]_[\w]{12,}|github_pat_[\w]{12,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})\b/;

const TERMINAL_FAILURES = [
  ['missing_command', /command not found|not recognized as (?:the name of )?(?:a cmdlet|an internal or external command)|CommandNotFoundException/iu],
  ['missing_file', /\bENOENT\b|no such file or directory|cannot find path/iu],
  ['missing_module', /\b(?:ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND)\b|cannot find module/iu],
  ['missing_script', /missing script:/iu],
  ['permission_denied', /\b(?:EACCES|EPERM)\b|access (?:is )?denied|permission denied/iu],
  ['invalid_argument', /\b(?:ERR_INVALID_ARG_TYPE|EINVAL)\b|unknown option|unrecognized (?:option|argument)/iu],
  ['execution_policy_blocked', /PSSecurityException|about_Execution_Policies|running scripts is disabled|禁止运行脚本/iu],
  ['test_failure', /^(?:not ok\s+\d+|✖(?:\s+\d+)?)(?:\s+-|\s|$)/mu],
  ['assertion_failure', /\b(?:AssertionError|ERR_ASSERTION)\b/u],
  ['runtime_exception', /^(?:Error|TypeError|ReferenceError|SyntaxError|RangeError|URIError):/mu],
] as const;

const TYPESCRIPT_DIAGNOSTIC = /^(.+?\.(?:[cm]?[jt]sx?))\((\d+),(\d+)\): error (TS\d{3,5}): (.{1,500})$/u;
const NPM_ERROR_CODE = /^npm error code ([A-Z0-9_]{2,64})$/iu;
const MAX_FAILURE_DETAILS = 12;

function safeRepairTarget(filePath: string, rawLine: string, rawColumn: string, directory?: string): AgentProjectRepairTarget | undefined {
  const file = filePath.replace(/\\/gu, '/');
  const rawRoot = (directory || '').replace(/\\/gu, '/');
  const root = rawRoot === '/' ? '' : rawRoot.replace(/\/+$/u, '');
  const windowsRoot = /^[A-Za-z]:/u.test(root) || root.startsWith('//');
  const absolute = file.startsWith('/') || /^[A-Za-z]:\//u.test(file);
  let relative = file;
  if (absolute) {
    const prefix = root + '/';
    const matchesRoot = windowsRoot
      ? file.toLowerCase().startsWith(prefix.toLowerCase())
      : file.startsWith(prefix);
    if ((!root && rawRoot !== '/') || !matchesRoot) return undefined;
    relative = file.slice(prefix.length);
  }
  const segments = relative.split('/').filter((segment) => segment && segment !== '.');
  if (!segments.length || segments.includes('..') || segments.some((segment) => segment.includes(':'))) return undefined;
  const line = Number(rawLine);
  const column = Number(rawColumn);
  if (!Number.isSafeInteger(line) || line < 1 || line > 1_000_000
    || !Number.isSafeInteger(column) || column < 1 || column > 1_000_000) return undefined;
  return { path: segments.join('/'), line, column };
}

function uniqueRepairTargets(candidates: Iterable<AgentProjectRepairTarget>): AgentProjectRepairTarget[] {
  const targets: AgentProjectRepairTarget[] = [];
  const seen = new Set<string>();
  for (const target of candidates) {
    const key = target.path + ':' + target.line + ':' + target.column;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push(target);
    if (targets.length >= 4) break;
  }
  return targets;
}

function typeScriptRepairTargets(output: string, directory?: string): AgentProjectRepairTarget[] {
  const targets: AgentProjectRepairTarget[] = [];
  for (const rawLine of output.replace(/\r\n?/gu, '\n').split('\n')) {
    const match = TYPESCRIPT_DIAGNOSTIC.exec(rawLine.trim());
    if (!match) continue;
    const target = safeRepairTarget(match[1], match[2], match[3], directory);
    if (target) targets.push(target);
  }
  return uniqueRepairTargets(targets);
}

function runtimeStackRepairTargets(output: string, directory: string | undefined): AgentProjectRepairTarget[] {
  if (!directory) return [];
  const targets: AgentProjectRepairTarget[] = [];
  for (const rawLine of output.replace(/\r\n?/gu, '\n').split('\n')) {
    const frame = /^\s*at\s+(.+)$/u.exec(rawLine)?.[1]?.trim();
    if (!frame) continue;
    const parenthesis = frame.lastIndexOf('(');
    const location = parenthesis >= 0 && frame.endsWith(')') ? frame.slice(parenthesis + 1, -1) : frame;
    const match = /^(.+):(\d{1,7}):(\d{1,7})$/u.exec(location);
    if (!match) continue;
    const target = safeRepairTarget(match[1], match[2], match[3], directory);
    if (target) targets.push(target);
  }
  return uniqueRepairTargets(targets);
}
function projectFailureClassification(
  command: string | undefined,
  output: string,
  categories: string[],
  directory?: string,
): { failureKind?: AgentProjectFailureKind; dependencyRuntime?: AgentProjectDependencyRuntime; missingCommand?: string; repairTargets?: AgentProjectRepairTarget[] } {
  const missingCommandMatch = /(?:^|\n)\s*(?:[A-Za-z0-9_-]+:\s+\d+:\s*)?([A-Za-z0-9][A-Za-z0-9._-]{0,79}):\s*(?:not found|command not found)\b/iu.exec(output)
    || /(?:The term\s+|^\s*)(?:'|")?([A-Za-z0-9][A-Za-z0-9._-]{0,79})(?:'|")?\s+is not recognized as (?:the name of )?(?:a cmdlet|an internal or external command)/imu.exec(output);
  const missingCommand = missingCommandMatch?.[1];
  if (categories.includes('missing_command') || missingCommand) {
    return { failureKind: 'missing_executable', ...(missingCommand ? { missingCommand } : {}) };
  }
  const hasTypeScriptError = output.replace(/\r\n?/gu, '\n').split('\n')
    .some((line) => TYPESCRIPT_DIAGNOSTIC.test(line.trim()));
  if (hasTypeScriptError) {
    const repairTargets = typeScriptRepairTargets(output, directory);
    return { failureKind: 'type_error', ...(repairTargets.length ? { repairTargets } : {}) };
  }
  if (categories.includes('runtime_exception') || categories.includes('assertion_failure')) {
    const repairTargets = runtimeStackRepairTargets(output, directory);
    if (repairTargets.length) return { repairTargets };
  }
  const token = /^\s*(?:"([^"]+)"|'([^']+)'|(\S+))/u.exec(command || '');
  const executable = (token?.[1] || token?.[2] || token?.[3] || '').split(/[\\/]/u).at(-1)?.toLowerCase().replace(/\.(?:cmd|exe|bat)$/u, '') || '';
  const runtime: AgentProjectDependencyRuntime | undefined = /^(?:python(?:3(?:\.\d{1,2})?)?|py)$/u.test(executable) ? 'python'
    : /^(?:node|npm|npx|pnpm|yarn|bun)$/u.test(executable) ? 'node'
      : executable === 'go' ? 'go'
        : executable === 'cargo' ? 'cargo'
          : executable === 'dotnet' ? 'dotnet' : undefined;
  if (!runtime) return {};
  const missingDependency = runtime === 'python'
    ? /(?:ModuleNotFoundError|ImportError)\s*:\s*No module named\b/iu.test(output)
    : runtime === 'node'
      ? /\b(?:ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND)\b|Cannot find (?:package|module)\b/iu.test(output)
      : runtime === 'go'
        ? /no required module provides package|missing go\.sum entry/iu.test(output)
        : runtime === 'cargo'
          ? /no matching package named\s+[`'"].+?[`'"].*found|failed to download (?:from|crate)/iu.test(output)
          : /\b(?:NETSDK1004|NU1101|NU1102)\b/iu.test(output);
  return missingDependency ? { failureKind: 'missing_dependency', dependencyRuntime: runtime } : {};
}

function safeDiagnosticMessage(value: string) {
  if (PRIVATE_LINE.test(value) || TOKEN.test(value)) return '';
  return value
    .replace(/["'“”‘’`]([^"'“”‘’`\r\n]{80,})["'“”‘’`]/gu, '[具体值已隐藏]')
    .replace(TOKEN, '[凭据已隐藏]')
    .replace(/(?:[a-z]:\\|\\\\|\/)[^\s"'<>|]+/giu, '[路径已隐藏]')
    .replace(/[\u0000-\u001f\u007f]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function failureDetails(output: string) {
  const details: string[] = [];
  const seen = new Set<string>();
  let locationAdded = false;
  const add = (value: string) => {
    const detail = value.slice(0, 500);
    if (detail && !seen.has(detail) && details.length < MAX_FAILURE_DETAILS) {
      seen.add(detail);
      details.push(detail);
    }
  };
  const testFailure = /^(?:not ok\s+(\d+)(?:\s+-\s*|\s+)|✖(?:\s+(\d+))?(?:\s+-\s*|\s+)?)(.+?)(?:\s+\(\d+(?:\.\d+)?\s*ms\))?$/u;
  const testFailureCount = /^(?:ℹ\s+|#\s*)?fail\s+([1-9]\d*)$/iu;
  const runtimeError = /^(AssertionError|TypeError|ReferenceError|SyntaxError|RangeError|URIError|Error)(?:\s+\[([A-Z][A-Z0-9_]{2,63})\])?:\s*(.{1,700})$/u;
  const location = /:(\d{1,6}):(\d{1,6})[)'"\s,]*$/u;
  for (const rawLine of output.replace(CONTROL_SGR, '').replace(/\r\n?/gu, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const typescript = TYPESCRIPT_DIAGNOSTIC.exec(line);
    if (typescript) {
      const message = safeDiagnosticMessage(typescript[5]);
      if (!message) continue;
      add('TypeScript ' + typescript[4] + '（第 ' + typescript[2] + ' 行，第 ' + typescript[3] + ' 列）：' + message);
    }
    const npmCode = NPM_ERROR_CODE.exec(line);
    if (npmCode) add('包管理器错误码：' + npmCode[1]);
    const failedTest = testFailure.exec(line);
    if (failedTest) {
      const title = failedTest[3] ? safeDiagnosticMessage(failedTest[3]) : '';
      const number = failedTest[1] || failedTest[2];
      add('测试失败' + (number ? ' #' + number : '') + (title ? '：' + title : ''));
    }
    const failCount = testFailureCount.exec(line);
    if (failCount) add('测试失败数：' + failCount[1]);
    if (!locationAdded && /^(?:at\b|location:)/iu.test(line)) {
      const position = location.exec(line);
      if (position) {
        add('代码位置：第 ' + position[1] + ' 行，第 ' + position[2] + ' 列');
        locationAdded = true;
      }
    }
    const exception = runtimeError.exec(line);
    if (exception) {
      const message = safeDiagnosticMessage(exception[3]);
      const identity = exception[1] + (exception[2] ? '（' + exception[2] + '）' : '');
      add('运行时错误：' + identity + (message ? '：' + message : ''));
    }
    if (details.length >= MAX_FAILURE_DETAILS) break;
  }
  return details;
}

/** Return only structured, redacted diagnostics to the model; full output stays in local command receipts. */
export function projectTerminalDiagnostics(result: Pick<AgentCommandStep, 'stdout' | 'stderr' | 'outputTruncated' | 'exitCode' | 'directory'> & { command?: string }, probe?: string) {
  const observation = projectObservation(result, probe);
  const output = result.stdout + '\n' + result.stderr;
  const categories = TERMINAL_FAILURES.filter(([, pattern]) => pattern.test(output)).map(([code]) => code);
  const typeScriptCodes = [...new Set(output.match(/\bTS\d{3,5}(?=:|$)/gm) || [])].slice(0, 12);
  const details = result.exitCode !== 0 ? failureDetails(output) : [];
  const classification = result.exitCode !== null && result.exitCode !== 0
    ? projectFailureClassification(result.command, output, categories, result.directory) : {};
  if (categories.includes('execution_policy_blocked')) {
    details.unshift('PowerShell 执行策略阻止了 .ps1 入口；改用同一工具的 .cmd/.exe 入口（如 npm.cmd），不要修改系统执行策略。');
  }
  return {
    ...(observation ? { observation } : {}),
    exitCode: result.exitCode,
    outputTruncated: result.outputTruncated,
    categories,
    typeScriptCodes,
    failureDetails: details.slice(0, MAX_FAILURE_DETAILS),
    ...classification,
  };
}
