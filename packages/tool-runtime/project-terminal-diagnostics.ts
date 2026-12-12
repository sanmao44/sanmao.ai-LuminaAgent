import type { AgentCommandStep } from '../contracts/local-command';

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

const TYPESCRIPT_DIAGNOSTIC = /^.+?\.(?:[cm]?[jt]sx?)\((\d+),(\d+)\): error (TS\d{3,5}): (.{1,500})$/u;
const NPM_ERROR_CODE = /^npm error code ([A-Z0-9_]{2,64})$/iu;
const MAX_FAILURE_DETAILS = 12;
const MAX_MODEL_OUTPUT_PER_STREAM = 4_000;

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

function observedOutput(value: string) {
  let redactedLineCount = 0;
  const lines = value.replace(CONTROL_SGR, '').replace(/\r\n?/gu, '\n').split('\n').map((line) => {
    if (!line.trim()) return '';
    const safe = safeDiagnosticMessage(line);
    if (!safe) {
      redactedLineCount += 1;
      return '[敏感行已隐藏]';
    }
    return safe;
  });
  const joined = lines.join('\n').trim();
  const truncated = joined.length > MAX_MODEL_OUTPUT_PER_STREAM;
  const text = truncated
    ? joined.slice(0, MAX_MODEL_OUTPUT_PER_STREAM) + '\n…（模型可见输出已截断）'
    : joined;
  return { text, redactedLineCount, truncated };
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
      const message = safeDiagnosticMessage(typescript[4]);
      if (!message) continue;
      add('TypeScript ' + typescript[3] + '（第 ' + typescript[1] + ' 行，第 ' + typescript[2] + ' 列）：' + message);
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

/** Give the model bounded, value-redacted output and diagnostics so later commands can use observed results. */
export function projectTerminalDiagnostics(result: Pick<AgentCommandStep, 'stdout' | 'stderr' | 'outputTruncated' | 'exitCode'>) {
  const output = result.stdout + '\n' + result.stderr;
  const stdout = observedOutput(result.stdout);
  const stderr = observedOutput(result.stderr);
  const categories = TERMINAL_FAILURES.filter(([, pattern]) => pattern.test(output)).map(([code]) => code);
  const typeScriptCodes = [...new Set(output.match(/\bTS\d{3,5}(?=:|$)/gm) || [])].slice(0, 12);
  const details = result.exitCode !== 0 ? failureDetails(output) : [];
  if (categories.includes('execution_policy_blocked')) {
    details.unshift('PowerShell 执行策略阻止了 .ps1 入口；改用同一工具的 .cmd/.exe 入口（如 npm.cmd），不要修改系统执行策略。');
  }
  return {
    exitCode: result.exitCode,
    outputTruncated: result.outputTruncated || stdout.truncated || stderr.truncated,
    observedOutput: {
      stdout: stdout.text,
      stderr: stderr.text,
      redactedLineCount: stdout.redactedLineCount + stderr.redactedLineCount,
      truncated: stdout.truncated || stderr.truncated,
    },
    categories,
    typeScriptCodes,
    failureDetails: details.slice(0, MAX_FAILURE_DETAILS),
  };
}
