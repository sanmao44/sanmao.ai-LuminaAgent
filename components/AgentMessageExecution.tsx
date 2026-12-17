import type { ComponentProps } from 'react';
import AgentApprovalCard, { type AgentApprovalOutcome } from './AgentApprovalCard';
import AgentApprovalResult from './AgentApprovalResult';
import AgentDeliveryBadge from './AgentDeliveryBadge';
import AgentProgressSummary from './AgentProgressSummary';

type Props = {
  content?: string;
  approval?: ComponentProps<typeof AgentApprovalCard>['approval'];
  approvalResult?: string;
  filesystemUndos?: ComponentProps<typeof AgentApprovalResult>['filesystemUndos'];
  verificationGap?: ComponentProps<typeof AgentDeliveryBadge>['verificationGap'];
  commandSteps?: ComponentProps<typeof AgentProgressSummary>['commandSteps'];
  progressSteps?: ComponentProps<typeof AgentProgressSummary>['steps'];
  executionPlan?: ComponentProps<typeof AgentProgressSummary>['executionPlan'];
  verificationSummary?: ComponentProps<typeof AgentProgressSummary>['verificationSummary'];
  live: boolean;
  onResolved: (outcome: AgentApprovalOutcome) => void;
};

/** Results and subsequent approvals share one command history. A new approval starts idle. */
export default function AgentMessageExecution(props: Props) {
  const { approval, approvalResult, filesystemUndos, verificationGap, commandSteps, progressSteps, executionPlan, verificationSummary, live, onResolved } = props;
  return <>
    {approval && <AgentApprovalCard key={approval.id} approval={approval} onResolved={onResolved} />}
    {approvalResult && (props.content !== approvalResult || Boolean(filesystemUndos?.length)) && <AgentApprovalResult message={approvalResult} filesystemUndos={filesystemUndos} onResolved={onResolved} />}
    {verificationGap && <AgentDeliveryBadge verificationGap={verificationGap} hasApproval={Boolean(approval)} />}
    <AgentProgressSummary steps={progressSteps} commandSteps={commandSteps} executionPlan={executionPlan} verificationSummary={verificationSummary} live={live} collapsible />
  </>;
}
