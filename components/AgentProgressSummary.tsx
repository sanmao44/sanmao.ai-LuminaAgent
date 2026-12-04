import type { AgentProgressStep } from '@/packages/contracts/agent';
import type { AgentCommandStep } from '@/packages/contracts/local-command';
import AgentCommandSteps from './AgentCommandSteps';

type Props = { steps?: readonly AgentProgressStep[]; commandSteps?: readonly AgentCommandStep[]; live?: boolean; collapsible?: boolean };

export function AgentProgressStepList({ steps = [], live = true }: Props) {
  if (!steps.length) return null;
  return (
    <ol className="agent-progress-steps" aria-label={steps.some((step) => step.stage === 'workspace_tool') ? '执行步骤' : '生成阶段记录'}>
      {steps.map((step, index) => (
        <li key={`${step.stage}-${index}`} data-status={step.status}>
          <span className="agent-progress-step-mark" aria-hidden="true">{step.status === 'completed' ? '✓' : step.status === 'failed' ? '!' : '–'}</span>
          <span>{step.message}{step.status === 'failed' ? '（未完成）' : step.status === 'cancelled' ? '（已停止）' : step.status === 'waiting' ? '（等待审批）' : step.status === 'active' ? (live ? '（进行中）' : '（结果未确认）') : ''}
            {step.durationMs !== undefined ? ` · ${step.durationMs < 1000 ? `${step.durationMs} ms` : `${(step.durationMs / 1000).toFixed(1)} s`}` : ''}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The reply keeps the observed stages without exposing model reasoning or draft output. */
export default function AgentProgressSummary({ steps = [], commandSteps = [], live = false, collapsible = false }: Props) {
  if (commandSteps.length) {
    return (
      <details className="agent-progress-summary">
        <summary>命令执行记录 · {commandSteps.length} 步</summary>
        <AgentCommandSteps steps={commandSteps} />
        <AgentProgressStepList steps={steps} live={live} />
      </details>
    );
  }
  if (!steps.length) return null;
  const hasTools = steps.some((step) => step.stage === 'workspace_tool');
  if (!collapsible && hasTools) return <AgentProgressStepList steps={steps} />;
  return (
    <details className="agent-progress-summary">
      <summary>{collapsible ? hasTools ? `执行记录 · ${steps.length} 步` : `处理过程 · ${steps.length} 个阶段` : `查看生成过程（${steps.length} 个阶段）`}</summary>
      <AgentProgressStepList steps={steps} live={live} />
    </details>
  );
}
