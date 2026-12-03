import type { AgentProgressStep } from '@/packages/contracts/agent';

type Props = { steps?: readonly AgentProgressStep[] };

export function AgentProgressStepList({ steps = [] }: Props) {
  if (!steps.length) return null;
  return (
    <ol className="agent-progress-steps" aria-label={steps.some((step) => step.stage === 'workspace_tool') ? '执行步骤' : '生成阶段记录'}>
      {steps.map((step, index) => (
        <li key={`${step.stage}-${index}`} data-status={step.status}>
          <span className="agent-progress-step-mark" aria-hidden="true">{step.status === 'completed' ? '✓' : step.status === 'failed' ? '!' : '–'}</span>
          <span>{step.message}{step.status === 'failed' ? '（未完成）' : step.status === 'cancelled' ? '（已停止）' : step.status === 'waiting' ? '（等待审批）' : step.status === 'active' ? '（执行中）' : ''}
            {step.durationMs !== undefined ? ` · ${step.durationMs < 1000 ? `${step.durationMs} ms` : `${(step.durationMs / 1000).toFixed(1)} s`}` : ''}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The reply keeps the observed stages without exposing model reasoning or draft output. */
export default function AgentProgressSummary({ steps = [] }: Props) {
  if (!steps.length) return null;
  if (steps.some((step) => step.stage === 'workspace_tool')) return <AgentProgressStepList steps={steps} />;
  return (
    <details className="agent-progress-summary">
      <summary>查看生成过程（{steps.length} 个阶段）</summary>
      <AgentProgressStepList steps={steps} />
    </details>
  );
}
