import type { AgentProgressStep } from '@/packages/contracts/agent';

type Props = { steps?: readonly AgentProgressStep[] };

export function AgentProgressStepList({ steps = [] }: Props) {
  if (!steps.length) return null;
  return (
    <ol className="agent-progress-steps" aria-label="生成阶段记录">
      {steps.map((step, index) => (
        <li key={`${step.stage}-${index}`} data-status={step.status}>
          <span className="agent-progress-step-mark" aria-hidden="true">{step.status === 'completed' ? '✓' : step.status === 'failed' ? '!' : '–'}</span>
          <span>{step.message}{step.status === 'failed' ? '（未完成）' : step.status === 'cancelled' ? '（已停止）' : ''}</span>
        </li>
      ))}
    </ol>
  );
}

/** The reply keeps the observed stages without exposing model reasoning or draft output. */
export default function AgentProgressSummary({ steps = [] }: Props) {
  if (!steps.length) return null;
  return (
    <details className="agent-progress-summary">
      <summary>查看生成过程（{steps.length} 个阶段）</summary>
      <AgentProgressStepList steps={steps} />
    </details>
  );
}
