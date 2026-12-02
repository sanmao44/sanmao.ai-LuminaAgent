import type { AgentProgressStep } from '@/packages/contracts/agent';
import { AgentProgressStepList } from './AgentProgressSummary';

type AgentMessagePendingProps = {
  content: string;
  elapsedSeconds?: number;
  steps?: AgentProgressStep[];
};

/** Pending reply presentation; elapsed-time calculation and lifecycle remain page-owned. */
export default function AgentMessagePending({ content, elapsedSeconds, steps = [] }: AgentMessagePendingProps) {
  const settledSteps = steps.filter((step) => step.status !== 'active');
  const current = steps.at(-1);
  return (
    <div className="message-pending">
      <span className="mini-loader" aria-hidden="true" />
      <div className="message-pending-body">
        <p className="pending" role={steps.length ? 'status' : undefined}>{current?.status === 'active' ? current.message : content}</p>
        <AgentProgressStepList steps={settledSteps} />
      </div>
      {elapsedSeconds !== undefined ? <span className="message-pending-clock">{elapsedSeconds}s</span> : null}
    </div>
  );
}
