import { agentDeliverableLabel } from '@/lib/agent-intent';
import { isVideoChatFile } from '@/lib/chat-file-preview';
import type { AgentVerificationGap } from '@/packages/contracts/agent-plan';
import type { ChatFile } from '@/lib/client-history';

type Props = {
  deliverable?: string;
  files?: readonly ChatFile[];
  hasApproval?: boolean;
  verificationGap?: AgentVerificationGap;
};

export default function AgentDeliveryBadge({ deliverable, files, hasApproval, verificationGap }: Props) {
  if (verificationGap && !hasApproval) {
    const draft = ['image_review', 'visual_review', 'html_runtime'].includes(verificationGap);
    return <small className="message-needs-input-badge">{draft ? '候选稿 · 尚未通过验收' : '验收未通过'}</small>;
  }
  if (files?.some(isVideoChatFile)) return <small className="message-deliverable-badge video">交付：视频文件</small>;
  if (hasApproval || !deliverable) return null;
  return (
    <small className={`message-deliverable-badge ${deliverable.toLowerCase()}`}>
      交付：{agentDeliverableLabel(deliverable)}
    </small>
  );
}
