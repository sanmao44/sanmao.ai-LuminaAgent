import WorkspaceIcon from "@/components/WorkspaceIcon";
import type { AgentProgressStep } from '@/packages/contracts/agent';
import type { AgentExecutionStep } from '@/packages/contracts/agent-execution-step';
import type { AgentExecutionPlanSummary, AgentVerificationSummary } from '@/packages/contracts/agent-plan';
import { isAgentCommandStep } from '@/packages/contracts/agent-execution-step';
import AgentCommandSteps from './AgentCommandSteps';
import AgentExecutionPlanCard from './AgentExecutionPlanCard';

type Props = {
  steps?: readonly AgentProgressStep[];
  commandSteps?: readonly AgentExecutionStep[];
  executionPlan?: AgentExecutionPlanSummary;
  verificationSummary?: AgentVerificationSummary;
  verificationHistorical?: boolean;
  live?: boolean;
  collapsible?: boolean;
};

export function AgentProgressStepList({ steps = [], live = true }: Props) {
  if (!steps.length) return null;
  return (
    <ol className="agent-progress-steps" aria-label={steps.some((step) => step.stage === 'workspace_tool') ? '执行步骤' : '生成阶段记录'}>
      {steps.map((step, index) => (
        <li key={`${step.stage}-${index}`} data-status={step.status}>
          <span className="agent-progress-step-mark" aria-hidden="true"><WorkspaceIcon size={15} name={step.status === 'completed' ? 'check' : step.status === 'failed' ? 'failed' : step.status === 'cancelled' ? 'cancelled' : 'waiting'} /></span>
          <span>{step.message}{step.status === 'failed' ? '（未完成）' : step.status === 'cancelled' ? '（已停止）' : step.status === 'waiting' ? '（等待审批）' : step.status === 'active' ? (live ? '（进行中）' : '（结果未确认）') : ''}
            {step.durationMs !== undefined ? ` · ${step.durationMs < 1000 ? `${step.durationMs} ms` : `${(step.durationMs / 1000).toFixed(1)} s`}` : ''}
          </span>
        </li>
      ))}
    </ol>
  );
}

function currentExecutionPlanStep(plan?: AgentExecutionPlanSummary) {
  if (!plan) return undefined;
  return plan.steps.find((step) => step.id === plan.currentStepId && ["pending", "running"].includes(step.status))
    || plan.steps.find((step) => step.status === "running")
    || plan.steps.find((step) => step.status === "pending");
}

function currentExecutionActivity(steps: readonly AgentProgressStep[], commandSteps: readonly AgentExecutionStep[], live: boolean) {
  const waitingStep = [...steps].reverse().find((step) => step.status === 'waiting');
  if (waitingStep) return { state: 'waiting' as const, label: waitingStep.message };

  const activeStep = [...steps].reverse().find((step) => step.status === 'active');
  const runningExecutionStep = [...commandSteps].reverse().find((step) => step.state === 'running');
  if (live && runningExecutionStep) {
    const label = runningExecutionStep.kind === 'tool'
      ? runningExecutionStep.actionLabel || runningExecutionStep.label
      : runningExecutionStep.label;
    return { state: 'running' as const, label };
  }
  if (live && activeStep) return { state: 'running' as const, label: activeStep.message };
  if (live) return { state: 'running' as const, label: '本轮任务仍在运行' };
  if (runningExecutionStep) return { state: 'uncertain' as const, label: runningExecutionStep.label };
  return null;
}
/** The reply keeps the observed stages without exposing model reasoning or draft output. */
export default function AgentProgressSummary({ steps = [], commandSteps = [], executionPlan, verificationSummary, verificationHistorical, live = false, collapsible = false }: Props) {
  // During a live run, show only the current plan step; the settled reply keeps
  // the complete plan as a collapsed, inspectable receipt.
  const planCard = executionPlan && !live ? <AgentExecutionPlanCard plan={executionPlan} verificationSummary={verificationSummary} verificationHistorical={verificationHistorical} /> : null;
  const activePlanStep = live ? currentExecutionPlanStep(executionPlan) : undefined;
  const showActivePlanStep = activePlanStep && !commandSteps.length && !steps.some((step) => step.stage === 'workspace_tool');
  const activePlanNotice = showActivePlanStep ? (
    <p className="agent-progress-current" role="status" aria-live="polite">当前步骤：{activePlanStep.label}</p>
  ) : null;
  if (commandSteps.length || steps.some((step) => step.stage === 'workspace_tool')) {
    const activity = currentExecutionActivity(steps, commandSteps, live);
    const commandReceipts = commandSteps.filter(isAgentCommandStep).filter((step) => step.kind !== 'file');
    const commandCount = commandReceipts.length;
    const startedCommandCount = commandReceipts.filter((step) => step.state !== 'unknown'
      && (step.started === true || step.started === undefined)).length;
    const unstartedCommandCount = commandReceipts.filter((step) => step.started === false).length;
    const uncertainCommandCount = commandReceipts.filter((step) => step.state === 'unknown' && step.started !== false).length;
    const commandSummaryLabel = commandCount
      ? startedCommandCount
        ? `已运行 ${startedCommandCount} 条命令${unstartedCommandCount ? ` · ${unstartedCommandCount} 条未启动` : ''}${uncertainCommandCount ? ` · ${uncertainCommandCount} 条状态待核` : ''}`
        : uncertainCommandCount
          ? `命令状态待核 · ${uncertainCommandCount} 条${unstartedCommandCount ? ` · ${unstartedCommandCount} 条未启动` : ''}`
          : `命令未启动 · ${unstartedCommandCount} 条`
      : null;
    const commandSummary = commandSummaryLabel ? (
      <span className="agent-progress-command-summary">
        <WorkspaceIcon name="terminal" size={15} />
        <span>{commandSummaryLabel}</span>
      </span>
    ) : null;
    const fileCount = commandSteps.filter((step) => isAgentCommandStep(step) && step.kind === 'file').length;
    const toolCount = commandSteps.filter((step) => step.kind === 'tool').length;
    const browserCount = commandSteps.filter((step) => step.kind === 'tool' && step.executor === 'browser').length;
    const webSearchCount = commandSteps.filter((step) => step.kind === 'tool' && step.executor === 'web_search').length;
    const otherToolCount = toolCount - browserCount - webSearchCount;
    const imageCount = commandSteps.filter((step) => step.kind === 'image').length;
    const delegationCount = commandSteps.filter((step) => step.kind === 'delegation').length;
    const workspaceChangeCount = commandSteps.filter((step) => step.kind === 'workspace').length;
    const omittedCount = commandSteps.reduce((count, step) => count + (step.kind === 'omitted' ? step.count : 0), 0);
    const workspaceStepCount = steps.filter((step) => step.stage === 'workspace_tool').length;
    const counts = [
      fileCount ? `${fileCount} 次文件操作` : '',
      browserCount ? `浏览器执行 ${browserCount} 步` : '',
      webSearchCount ? `网页搜索 ${webSearchCount} 次` : '',
      otherToolCount ? `其他工具 ${otherToolCount} 次` : '',
      imageCount ? `${imageCount} 次图像观察` : '',
      delegationCount ? `${delegationCount} 个子智能体` : '',
      workspaceChangeCount ? `${workspaceChangeCount} 次工作区核对` : '',
      omittedCount ? `另有 ${omittedCount} 条省略记录` : '',
      workspaceStepCount ? `${workspaceStepCount} 个工作区步骤` : '',
    ].filter(Boolean);
    const activityLabel = activity
      ? `${activity.state === 'waiting' ? '等待中' : activity.state === 'uncertain' ? '结果待核对' : '执行中'} · ${activity.label} · `
      : '';
    return <>{planCard}{activePlanNotice}<details className="agent-progress-summary">
      <summary>{activityLabel}{commandSummary || '执行过程'}{counts.length ? ` · ${counts.join(' · ')}` : ''}</summary>
      <AgentCommandSteps steps={commandSteps} live={live} />
      {commandCount && steps.length && !workspaceStepCount ? (
        <details className="agent-command-stages">
          <summary>处理阶段 · {steps.length}</summary>
          <AgentProgressStepList steps={steps} live={live} />
        </details>
      ) : <AgentProgressStepList steps={steps} live={live} />}
    </details></>;
  }
  if (!steps.length) return <>{planCard}{activePlanNotice}</>;
  return (
    <>{planCard}{activePlanNotice}<details className="agent-progress-summary">
      <summary>{collapsible ? `处理过程 · ${steps.length} 个阶段` : `查看生成过程（${steps.length} 个阶段）`}</summary>
      <AgentProgressStepList steps={steps} live={live} />
    </details></>
  );
}
