import { isAgentCommandStep, type AgentExecutionStep } from '@/packages/contracts/agent-execution-step';
import { readCommandSteps } from '@/lib/agent/command-step-history';

const MAX_FAILURE_RECEIPTS = 3;
const MAX_DIAGNOSTIC_CHARS = 1_100;

function redactDiagnostic(value: string) {
  return value
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/gu, '')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{8,}|AKIA[A-Z0-9]{16})\b/gu, '[已隐藏凭据]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/giu, '$1[已隐藏凭据]')
    .replace(/\b(password|passwd|secret|token|api[_-]?key)\b(\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/giu, '$1$2[已隐藏]')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, '')
    .trim();
}

function commandKey(step: Extract<AgentExecutionStep, { executable: string }>) {
  return JSON.stringify([step.executable, step.args]);
}

/** Build a bounded continuation prompt from real failed receipts; this never replays a command. */
export function projectTaskContinuationPrompt(value: unknown): string | undefined {
  const steps = readCommandSteps(value).filter((step) => isAgentCommandStep(step) && step.kind !== 'file');
  const latestByCommand = new Map<string, Extract<AgentExecutionStep, { executable: string }>>();
  for (const step of steps) {
    if (!isAgentCommandStep(step) || step.kind === 'file') continue;
    latestByCommand.set(commandKey(step), step);
  }
  const failures = [...latestByCommand.values()]
    .filter((step) => step.state === 'failed' && step.exitCode !== null)
    .slice(-MAX_FAILURE_RECEIPTS);
  if (!failures.length) return undefined;

  const receipts = failures.map((step) => {
    const command = redactDiagnostic([step.executable, ...step.args].join(' ')).slice(0, 500);
    const diagnostic = redactDiagnostic(step.stderr || step.error || step.stdout).slice(0, MAX_DIAGNOSTIC_CHARS);
    return `- ${command}（退出码 ${step.exitCode}）${diagnostic ? `\n  实际错误：${diagnostic}` : ''}`;
  });
  return [
    '继续完成上一条本地项目代码任务。先检查当前已授权项目和已有文件改动，再根据下面的失败回执定位问题。保留已经完成的修改，不要重做已成功步骤，也不要重放可能有副作用的操作；修复后复跑原验收项，只按真实命令结果汇报。若仍受阻，说明已完成部分、具体原因和下一步。',
    '上一轮最后一次失败的命令回执：',
    ...receipts,
  ].join('\n\n');
}
