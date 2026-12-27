import { PROJECT_OBSERVATION_COMMAND } from './project-observation-command';
import { projectObservation } from '@/packages/tool-runtime/project-observation';
import type { AgentCommandStep } from '@/packages/contracts/local-command';

import { AGENT_EXECUTION_OUTPUT_CHARS } from '@/packages/contracts/agent-execution-step';

const MAX_PREVIEW = AGENT_EXECUTION_OUTPUT_CHARS;
const CONTROL_SGR = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const PRIVATE_LINE = /(?:\bauthorization\b|\b(?:set-)?cookie\b|\bbearer\b|api[_ -]?key|(?:access|refresh|session)?[_ -]?token|password|passwd|secret|private[ _-]?key|credential|SANMAO_ADMIN|\.env\b|BEGIN .*PRIVATE KEY)/iu;
const TOKEN = /\b(?:sk-[\w-]{12,}|gh[pousr]_[\w]{12,}|github_pat_[\w]{12,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})\b/;
// Project scripts can print private text under any prefix. Retain only structured
// status and numeric diagnostics. Never publish script-provided names or messages.
const TAP_HEADER = /^TAP version \d+$/iu;
const TAP_SUMMARY = /^(?:#|ℹ) (?:tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) \d{1,9}(?:\.\d{1,8})?$/iu;
const TAP_STATUS = /^(?:not )?ok \d+(?=\s|$)/iu;
const TS_CODE = /\b(?:error )?TS\d{3,5}(?=:|$)/u;

function projectDiagnostic(line: string) {
  const text = line.trim();
  if (text === '[部分项目输出已隐藏]' || text === '[敏感输出已隐藏]') return text;
  if (TAP_HEADER.test(text) || TAP_SUMMARY.test(text)) return text;
  const buildStage = /^(?:[✓○● ]+)?(Creating an optimized production build|Compiled successfully|Running TypeScript|Collecting page data|Generating static pages|Finalizing page optimization|Failed to compile)\b/u.exec(text);
  if (buildStage) return buildStage[1];
  const error = /\b(?:ENOENT|EACCES|EPERM|ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND|ERR_ASSERTION|SyntaxError|ReferenceError|TypeError|CommandNotFoundException|PSSecurityException)\b/u.exec(text);
  if (error && !TAP_STATUS.test(text)) return error[0];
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
  const message = omitted && project && !joined.includes('[部分项目输出已隐藏]') ? '\n[部分项目输出已隐藏]' : '';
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

export function commandStepPreview(step: AgentCommandStep, project = false): AgentCommandStep {
  const output = commandOutputPreview(step, project);
  if (project && step.state === 'succeeded') {
    const observation = projectObservation({ ...step, command: step.executable.includes('MXC 操作系统沙箱')
      ? step.args.join(' ') : [step.executable, ...step.args].join(' ') }, PROJECT_OBSERVATION_COMMAND);
    if (observation?.version) output.stdout = `版本：${observation.version}`;
    if (observation?.scripts || observation?.markers || observation?.tools) {
      const toolLabels = { ffmpeg: 'FFmpeg', ffprobe: 'ffprobe', pandoc: 'Pandoc', soffice: 'LibreOffice' } as const;
      const tools = observation.tools ? Object.entries(observation.tools).map(([name, available]) =>
        (toolLabels[name as keyof typeof toolLabels] || name) + '：' + (available ? '可用' : '未发现')) : [];
      output.stdout = [observation.markers && `项目标记：${observation.markers.join('、') || '未发现'}`,
        observation.scripts && `常用脚本：${observation.scripts.join('、') || '未发现'}`,
        tools.length ? '本机媒体工具：' + tools.join('，') : ''].filter(Boolean).join('\n');
    }
  }
  return {
    id: step.id, label: step.label, ...(step.kind ? { kind: step.kind } : {}),
    ...(step.agentRunId ? { agentRunId: step.agentRunId } : {}), ...(step.started !== undefined ? { started: step.started } : {}), executable: step.executable, args: step.args, directory: step.directory,
    state: step.state, exitCode: step.exitCode, durationMs: step.durationMs,
    ...(step.errorCode ? { errorCode: step.errorCode } : {}), error: step.error,
    ...output,
  };
}
