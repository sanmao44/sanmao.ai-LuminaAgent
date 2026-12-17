import type { AgentCommandStep } from '../contracts/local-command';
import type { AgentProjectDependencyRuntime, AgentProjectFailureKind } from '../contracts/project-terminal';
import { projectObservation } from './project-observation';

const CONTROL_SGR = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const PRIVATE_LINE = /(?:\bauthorization\b|\b(?:set-)?cookie\b|\bbearer\b|api[_ -]?key|(?:access|refresh|session)?[_ -]?token|password|passwd|secret|private[ _-]?key|credential|SANMAO_ADMIN|\.env\b|BEGIN .*PRIVATE KEY)/iu;
const TOKEN = /\b(?:sk-[\w-]{12,}|gh[pousr]_[\w]{12,}|github_pat_[\w]{12,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})\b/;

const TERMINAL_FAILURES = [
  ['missing_command', /command not found|(?:^|\n)(?:\S+:\s*){0,2}[A-Za-z0-9][A-Za-z0-9._-]{0,79}: (?:command )?not found\b|not recognized as (?:the name of )?(?:a cmdlet|an internal or external command)|CommandNotFoundException/iu],
  ['missing_file', /\bENOENT\b|no such file or directory|cannot find path/iu],
  ['missing_module', /\b(?:ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND)\b|cannot find (?:module|package)|No module named|no matching package named [^\r\n]* found|failed to get `[^`]+` as a dependency|failed to download from `https:\/\/(?:index|static)\.crates\.io\/|\b(?:NETSDK1004|NU1101|NU1102)\b/iu],
  ['missing_script', /missing script:/iu],
  ['permission_denied', /\b(?:EACCES|EPERM)\b|access (?:is )?denied|permission denied/iu],
  ['invalid_argument', /\b(?:ERR_INVALID_ARG_TYPE|EINVAL)\b|unknown option|unrecognized (?:option|argument)/iu],
  ['execution_policy_blocked', /PSSecurityException|about_Execution_Policies|running scripts is disabled|禁止运行脚本/iu],
  ['test_failure', /^(?:not ok\s+\d+|✖(?:\s+\d+)?)(?:\s+-|\s|$)/mu],
  ['assertion_failure', /\b(?:AssertionError|ERR_ASSERTION)\b/u],
  ['syntax_error', /^(?:SyntaxError):|\bUnexpected token\b|\bUnexpected end of input\b/mu],
  ['runtime_exception', /^(?:Error|TypeError|ReferenceError|SyntaxError|RangeError|URIError):/mu],
] as const;

const TYPESCRIPT_DIAGNOSTIC = /^(.+?\.(?:[cm]?[jt]sx?))\((\d+),(\d+)\): error (TS\d{3,5}): (.{1,500})$/u;
const NPM_ERROR_CODE = /^npm error code ([A-Z0-9_]{2,64})$/iu;
const CARGO_DEPENDENCY_FAILURE = /no matching package named [^\r\n]* found|failed to get `[^`]+` as a dependency|failed to download from `https:\/\/(?:index|static)\.crates\.io\//iu;
const DOTNET_DEPENDENCY_FAILURE = /\b(?:NETSDK1004|NU1101|NU1102)\b/iu;
const MAX_FAILURE_DETAILS = 6;
const MAX_DIAGNOSTIC_CHARS = 280;
const GO_DEPENDENCY_FAILURE = /(?:no required module provides package|missing go\.sum entry for module|module lookup disabled by GOPROXY=off|cannot find module providing package|go:\s+downloading[^\r\n]*(?:\r?\n[\s\S]{0,1200})?(?:proxy\.golang\.org|connection refused|network is unreachable|no such host))/iu;

function failureKind(categories: readonly string[], typeScriptCodes: readonly string[]): AgentProjectFailureKind {
  if (categories.includes('missing_module')) return 'missing_dependency';
  if (categories.includes('missing_command') || categories.includes('missing_script')) return 'missing_executable';
  if (categories.includes('execution_policy_blocked') || categories.includes('permission_denied')) return 'permission_failure';
  if (typeScriptCodes.length) return 'type_error';
  if (categories.includes('test_failure') || categories.includes('assertion_failure')) return 'test_failure';
  if (categories.includes('syntax_error')) return 'syntax_error';
  if (categories.includes('missing_file') || categories.includes('invalid_argument')) return 'environment_failure';
  return 'unknown';
}

function dependencyRuntime(output: string, command = ''): AgentProjectDependencyRuntime {
  if (/\b(?:ModuleNotFoundError|ImportError)\b|\bNo module named\b/iu.test(output)) return 'python';
  if (/\b(?:ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND)\b|\bCannot find (?:module|package)\b/iu.test(output)) return 'node';
  if (/^go(?:\.exe)?\s+(?:test|run|build|vet|list)\b/iu.test(command) && GO_DEPENDENCY_FAILURE.test(output)) return 'go';
  if (/^cargo(?:\.exe)?\s+(?:test|run|build|check|clippy|doc|bench|metadata)\b/iu.test(command) && CARGO_DEPENDENCY_FAILURE.test(output)) return 'cargo';
  if (/^dotnet(?:\.exe)?\s+(?:build|test|run|publish|pack)\b/iu.test(command) && DOTNET_DEPENDENCY_FAILURE.test(output)) return 'dotnet';
  return 'unknown';
}

function missingCommand(output: string) {
  const patterns = [
    /^(?:\S+:\s*){0,2}([A-Za-z0-9][A-Za-z0-9._-]{0,79}): (?:command )?not found\b/imu,
    /(?:The term\s+)?['"`]([A-Za-z0-9][A-Za-z0-9._-]{0,79})['"`] is not recognized\b/iu,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(output);
    if (match?.[1]) return match[1];
  }
}

function recoveryHint(kind: AgentProjectFailureKind, runtime?: AgentProjectDependencyRuntime, missingExecutable?: string) {
  switch (kind) {
    case 'missing_dependency':
      if (runtime === 'python') return 'Python 解释器已识别；仅当 requirements.txt 每项都固定版本并带 SHA-256 哈希，且没有其他 Python 锁管理器时，将 wheel 安装到项目内受控依赖目录，再复测原命令。';
      if (runtime === 'node') return '先核对锁文件；仅在锁文件可信且只指向官方 npm registry 时运行固定依赖恢复命令，然后复测原检查。';
      if (runtime === 'go') return 'Go 模块依赖缺失：仅在 go.mod/go.sum 完整、无 replace/workspace 且校验数据有效时，通过官方 Go module proxy 和 checksum database 下载固定依赖，再复测原命令。';
      if (runtime === 'cargo') return 'Rust crate 依赖缺失：仅在 Cargo.lock 所有 registry 来源均为 crates.io 且校验和完整、没有 Cargo source override 时运行 cargo fetch --locked，然后复测原命令。';
      if (runtime === 'dotnet') return 'NuGet 依赖或项目 assets 缺失：仅在单个 .NET 项目具有完整 packages.lock.json、没有自定义 NuGet 源配置时，从 nuget.org 执行 locked restore，再复测原命令。';
      return '先根据具体运行时报错识别依赖生态，再核对对应的锁文件；不要把未知模块错误映射成 npm 或 pip 安装。';
    case 'missing_executable':
      if (missingExecutable?.toLowerCase() === 'go' || missingExecutable?.toLowerCase() === 'go.exe') return 'SANMAO 会在 Go 命令缺失时尝试从 Go 官方稳定清单下载、校验并安装工具链，然后重跑原命令。若准备失败，根据执行步骤和失败详情继续排查网络、系统架构或归档校验问题；不要改用未经核验的下载源。';
      if (missingExecutable?.toLowerCase() === 'dotnet' || missingExecutable?.toLowerCase() === 'dotnet.exe') return 'SANMAO 会在明确的 .NET SDK 命令缺少 dotnet 时，从 Microsoft 官方发布清单选择当前平台 SDK；遵循授权项目目录内的 global.json 固定版本，校验 SHA-512 后私有安装并重跑原命令。若准备失败，根据执行步骤检查版本、网络或架构；不会改写系统 PATH。';
      return '先盘点项目脚本、node_modules/.bin 和已安装 CLI，选已存在的最小替代命令；不要假设宿主机已安装。';
    case 'syntax_error': return '读取报错涉及的文件，修复语法或运行时错误后复测原命令。';
    case 'type_error': return '读取对应源码和类型定义，修复类型错误后复测原命令。';
    case 'test_failure': return '定位失败测试和相关实现，只修复当前失败原因，然后复测原命令。';
    case 'permission_failure': return '改用同一 CLI 的 .cmd/.exe 入口或已授权路径；不要修改系统安全策略。';
    case 'environment_failure': return '检查项目配置、路径和运行时版本，选择最小修复后复测；不要扩大权限或联网范围。';
    default: return '依据筛选后的诊断先定位原因，再选择最小修复并复测原命令；不要重复原失败调用。';
  }
}

/** Keep only a project-relative source path; never expose the host path. */
function projectRelativePath(value: string, directory?: string) {
  const raw = value.trim().replace(/^['"`]|['"`]$/gu, '').replace(/\\/gu, '/');
  const root = String(directory || '').trim().replace(/\\/gu, '/').replace(/\/+$/u, '');
  if (!raw || !root || !/^(?:[a-z]:\/|\/)/iu.test(raw) || !/^(?:[a-z]:\/|\/)/iu.test(root)) return '';
  const rootKey = root.toLocaleLowerCase('en-US');
  const rawKey = raw.toLocaleLowerCase('en-US');
  const prefix = root.endsWith('/') ? root : root + '/';
  const prefixKey = rootKey.endsWith('/') ? rootKey : rootKey + '/';
  if (!rawKey.startsWith(prefixKey)) return '';
  const relative = raw.slice(prefix.length).replace(/^\/+|\/+$/gu, '');
  return relative && !relative.split('/').some(part => part === '..') ? relative : '';
}

function repairTargets(output: string, directory?: string) {
  const targets: Array<{ path: string; line: number; column: number }> = [];
  const seen = new Set<string>();
  const add = (file: string, line: string, column: string) => {
    const path = projectRelativePath(file, directory);
    const row = Number(line);
    const col = Number(column);
    if (!path || !Number.isInteger(row) || !Number.isInteger(col) || row < 1 || col < 1) return;
    const key = `${path}:${row}:${col}`;
    if (!seen.has(key) && targets.length < 4) {
      seen.add(key);
      targets.push({ path, line: row, column: col });
    }
  };
  for (const match of output.matchAll(/^(.+?\.(?:[cm]?[jt]sx?))\((\d+),(\d+)\): error TS\d{3,5}:/gmu)) add(match[1], match[2], match[3]);
  for (const match of output.matchAll(/(?:\(|\s)([a-z]:[\\/][^()\s]+|\/[^()\s]+):(\d{1,6}):(\d{1,6})\)?/giu)) add(match[1], match[2], match[3]);
  return targets;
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

function failureDetails(output: string, directory?: string) {
  const details: string[] = [];
  const seen = new Set<string>();
  let locationAdded = false;
  const add = (value: string) => {
    const detail = value.slice(0, MAX_DIAGNOSTIC_CHARS);
    if (detail && !seen.has(detail) && details.length < MAX_FAILURE_DETAILS) {
      seen.add(detail);
      details.push(detail);
    }
  };
  const testFailure = /^(?:not ok\s+(\d+)(?:\s+-\s*|\s+)|✖(?:\s+(\d+))?(?:\s+-\s*|\s+)?)(.+?)(?:\s+\(\d+(?:\.\d+)?\s*ms\))?$/u;
  const testFailureCount = /^(?:ℹ\s+|#\s*)?fail\s+([1-9]\d*)$/iu;
  const runtimeError = /^(AssertionError|TypeError|ReferenceError|SyntaxError|RangeError|URIError|Error)(?:\s+\[([A-Z][A-Z0-9_]{2,63})\])?:\s*(.{1,700})$/u;
  const location = /(?:\(?)([^()\s]+):(\d{1,6}):(\d{1,6})\)?[)'"\s,]*$/u;
  for (const rawLine of output.replace(CONTROL_SGR, '').replace(/\r\n?/gu, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const typescript = TYPESCRIPT_DIAGNOSTIC.exec(line);
    if (typescript) {
      const message = safeDiagnosticMessage(typescript[5]);
      if (!message) continue;
      const file = projectRelativePath(typescript[1], directory);
      add('TypeScript ' + typescript[4] + '（第 ' + typescript[2] + ' 行，第 ' + typescript[3] + ' 列' + (file ? '，文件 ' + file : '') + '）：'+ message);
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
        const file = projectRelativePath(position[1], directory);
        add('代码位置：第 ' + position[2] + ' 行，第 ' + position[3] + ' 列' + (file ? '（文件 ' + file + '）' : ''));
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
export function projectTerminalDiagnostics(result: Pick<AgentCommandStep, 'stdout' | 'stderr' | 'outputTruncated' | 'exitCode' | 'error'> & { command?: string; directory?: string }, probe?: string) {
  const observation = projectObservation(result, probe);
  const output = result.stdout + '\n' + result.stderr;
  const categories = TERMINAL_FAILURES.filter(([, pattern]) => pattern.test(output)).map(([code]) => code);
  const typeScriptCodes = [...new Set(output.match(/\bTS\d{3,5}(?=:|$)/gm) || [])].slice(0, 12);
  const details = result.exitCode !== 0 ? failureDetails(output, result.directory) : [];
  const executionError = typeof result.error === 'string' ? safeDiagnosticMessage(result.error).slice(0, MAX_DIAGNOSTIC_CHARS) : '';
  if (executionError && !details.includes(executionError)) details.unshift(executionError);
  const targets = result.exitCode !== 0 ? repairTargets(output, result.directory) : [];
  if (categories.includes('execution_policy_blocked')) {
    details.unshift('PowerShell 执行策略阻止了 .ps1 入口；改用同一工具的 .cmd/.exe 入口（如 npm.cmd），不要修改系统执行策略。');
  }
  const command = String(result.command || '');
  const goDependencyFailure = /^go(?:\.exe)?\s+(?:test|run|build|vet|list)\b/iu.test(command)
    && GO_DEPENDENCY_FAILURE.test(output);
  const diagnosed = result.exitCode !== 0
    ? goDependencyFailure ? 'missing_dependency' : failureKind(categories, typeScriptCodes)
    : undefined;
  const diagnosedRuntime = diagnosed === 'missing_dependency' ? dependencyRuntime(output, command) : undefined;
  const missingExecutable = diagnosed === 'missing_executable' && categories.includes('missing_command')
    ? missingCommand(output) : undefined;
  return {
    ...(observation ? { observation } : {}),
    exitCode: result.exitCode,
    outputTruncated: result.outputTruncated,
    categories,
    typeScriptCodes,
    failureDetails: details.slice(0, MAX_FAILURE_DETAILS),
    ...(targets.length ? { repairTargets: targets } : {}),
    ...(diagnosed ? {
      failureKind: diagnosed,
      recoveryHint: recoveryHint(diagnosed, diagnosedRuntime, missingExecutable),
      ...(diagnosedRuntime ? { dependencyRuntime: diagnosedRuntime } : {}),
      ...(missingExecutable ? { missingCommand: missingExecutable } : {}),
    } : {}),
  };
}
