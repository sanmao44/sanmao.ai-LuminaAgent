import type { AgentAssistantRunStatus, AgentProgressStep } from '@/packages/contracts/agent';
import { AgentProgressStepList } from './AgentProgressSummary';

type AgentMessagePendingProps = {
  content: string;
  elapsedSeconds?: number;
  steps?: AgentProgressStep[];
  runStatus?: Pick<AgentAssistantRunStatus, 'state' | 'completedToolCalls' | 'executionPlan'>;
};

/** Pending reply presentation; elapsed-time calculation and lifecycle remain page-owned. */
export default function AgentMessagePending({ content, elapsedSeconds, steps = [], runStatus }: AgentMessagePendingProps) {
  const settledSteps = steps.filter((step) => step.status !== 'active');
  const current = steps.at(-1);
  const plan = runStatus?.executionPlan;
  const currentPlanStep = plan?.steps.find((step) => step.id === plan.currentStepId)
    || plan?.steps.find((step) => step.status === 'running');
  const runStateLabel = runStatus?.state === 'waiting_for_approval' ? '等待你批准下一步操作'
    : runStatus?.state === 'executing_approval' ? '正在执行已批准的操作'
      : runStatus?.state === 'waiting_for_input' ? '等待你补充信息'
        : runStatus?.state === 'paused' ? '任务已暂停'
          : runStatus?.state === 'pausing' ? '正在安全暂停'
            : runStatus?.state === 'cancelling' ? '正在停止任务'
              : '';
  const completedPlanSteps = plan?.steps.filter((step) => step.status === 'completed').length || 0;
  return (
    <div className="message-pending">
      <span className="mini-loader" aria-hidden="true" />
      <div className="message-pending-body">
        <p className="pending" role={steps.length ? 'status' : undefined}>{current?.status === 'active' ? current.message : content}</p>
        {plan ? (
          <div className="message-pending-run" role="status" aria-live="polite">
            <span>{runStateLabel || (currentPlanStep ? '当前步骤' : '任务进度')}</span>
            <strong>{runStateLabel || currentPlanStep?.label || `执行中 · 已完成 ${runStatus?.completedToolCalls || 0} 次工具调用`}</strong>
            {currentPlanStep ? <small>{currentPlanStep.purpose}</small> : null}
            <small>计划第 {plan.revision} 版 · {completedPlanSteps}/{plan.steps.length} 步已完成</small>
          </div>
        ) : runStateLabel ? <div className="message-pending-run" role="status" aria-live="polite"><strong>{runStateLabel}</strong></div> : null}
        <AgentProgressStepList steps={settledSteps} />
      </div>
      {elapsedSeconds !== undefined ? <span className="message-pending-clock">{elapsedSeconds}s</span> : null}
    </div>
  );
}
