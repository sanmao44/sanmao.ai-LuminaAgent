import type { AgentCommandStep } from '@/packages/contracts/local-command';

const MAX_PREVIEW = 4_000;
const CONTROL_SGR = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const PRIVATE_LINE = /(?:\bauthorization\b|\b(?:set-)?cookie\b|\bbearer\b|api[_ -]?key|(?:access|refresh|session)?[_ -]?token|password|passwd|secret|private[ _-]?key|credential|SANMAO_ADMIN|\.env\b|BEGIN .*PRIVATE KEY)/iu;
const TOKEN = /\b(?:sk-[\w-]{12,}|gh[pousr]_[\w]{12,}|github_pat_[\w]{12,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})\b/;
// Project scripts can print private text under any prefix. Retain only structured
// status and numeric diagnostics. Never publish script-provided names or messages.
const TAP_HEADER = /^TAP version \d+$/iu;
const TAP_SUMMARY = /^# (?:tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) \d+(?:\.\d+)?$/iu;
const TAP_STATUS = /^(?:not )?ok \d+(?=\s|$)/iu;
const TS_CODE = /\b(?:error )?TS\d{3,5}(?=:|$)/u;

function projectDiagnostic(line: string) {
  const text = line.trim();
  if (TAP_HEADER.test(text) || TAP_SUMMARY.test(text)) return text;
  return TAP_STATUS.exec(text)?.[0] ?? TS_CODE.exec(text)?.[0] ?? '';
}

function preview(text: string, project: boolean) {
  let omitted = false;
  const clean = text.replace(CONTROL_SGR, '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/gu, '');
  const lines = clean.split('\n').flatMap((line) => {
    if (!line.trim()) return [];
    if (PRIVATE_LINE.test(line) || TOKEN.test(line)) { omitted = true; return ['[敏感输出已隐藏]']; }
    if (!project) return line.startsWith('@hf-progress ') ? [] : [line.trimEnd()];
    const diagnostic = projectDiagnostic(line);
    omitted ||= diagnostic !== line;
    return diagnostic ? [diagnostic] : [];
  });
  const joined = lines.join('\n');
  const message = omitted && project ? '\n[部分项目输出已隐藏]' : '';
  const textLimit = MAX_PREVIEW - message.length;
  // Preserve the most recent lines when the live log has filled its viewport.
  const excerpt = joined.length > textLimit ? joined.slice(-textLimit).replace(/^[^\n]*\n/u, '') || joined.slice(-textLimit) : joined;
  return { text: (excerpt + message).trim(), limited: omitted || joined.length > textLimit };
}

export function commandOutputPreview(output: Pick<AgentCommandStep, 'stdout' | 'stderr' | 'outputTruncated'>, project: boolean) {
  const out = preview(output.stdout, project);
  const err = preview(output.stderr, project);
  return { stdout: out.text, stderr: err.text, outputTruncated: output.outputTruncated || out.limited || err.limited };
}

const TERMINAL_FAILURES = [
  ['missing_command', /command not found|not recognized as (?:the name of )?(?:a cmdlet|an internal or external command)|CommandNotFoundException/iu],
  ['missing_file', /\bENOENT\b|no such file or directory|cannot find path/iu],
  ['missing_module', /\b(?:ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND)\b|cannot find module/iu],
  ['missing_script', /missing script:/iu],
  ['permission_denied', /\b(?:EACCES|EPERM)\b|access (?:is )?denied|permission denied/iu],
  ['invalid_argument', /\b(?:ERR_INVALID_ARG_TYPE|EINVAL)\b|unknown option|unrecognized (?:option|argument)/iu],
] as const;

const TYPESCRIPT_DIAGNOSTIC = /^.+?\.(?:[cm]?[jt]sx?)\((\d+),(\d+)\): error (TS\d{3,5}): (.{1,500})$/u;
const NPM_ERROR_CODE = /^npm error code ([A-Z0-9_]{2,64})$/iu;
const MAX_FAILURE_DETAILS = 12;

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
  for (const rawLine of output.replace(CONTROL_SGR, '').replace(/\r\n?/gu, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line || PRIVATE_LINE.test(line) || TOKEN.test(line)) continue;
    const typescript = TYPESCRIPT_DIAGNOSTIC.exec(line);
    if (typescript) {
      const message = safeDiagnosticMessage(typescript[4]);
      if (!message) continue;
      const detail = `TypeScript ${typescript[3]}（第 ${typescript[1]} 行，第 ${typescript[2]} 列）：${message}`;
      if (!seen.has(detail)) { seen.add(detail); details.push(detail); }
    }
    const npmCode = NPM_ERROR_CODE.exec(line);
    if (npmCode) {
      const detail = `包管理器错误码：${npmCode[1]}`;
      if (!seen.has(detail)) { seen.add(detail); details.push(detail); }
    }
    if (details.length >= MAX_FAILURE_DETAILS) break;
  }
  return details;
}

/** Give the model bounded, value-redacted diagnostics; keep raw command output local. */
export function projectTerminalDiagnostics(result: Pick<AgentCommandStep, 'stdout' | 'stderr' | 'outputTruncated' | 'exitCode'>) {
  const output = result.stdout + '\n' + result.stderr;
  const categories = TERMINAL_FAILURES.filter(([, pattern]) => pattern.test(output)).map(([code]) => code);
  const typeScriptCodes = [...new Set(output.match(/\bTS\d{3,5}(?=:|$)/gm) || [])].slice(0, 12);
  return {
    exitCode: result.exitCode,
    outputTruncated: result.outputTruncated,
    categories,
    typeScriptCodes,
    failureDetails: result.exitCode !== 0 ? failureDetails(output) : [],
  };
}

export function commandStepPreview(step: AgentCommandStep, project = false): AgentCommandStep {
  return {
    id: step.id, label: step.label, executable: step.executable, args: step.args, directory: step.directory,
    state: step.state, exitCode: step.exitCode, durationMs: step.durationMs, error: step.error,
    ...commandOutputPreview(step, project),
  };
}
