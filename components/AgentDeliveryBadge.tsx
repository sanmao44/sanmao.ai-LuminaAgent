import { agentDeliverableLabel } from '@/lib/agent-intent';
import { isVideoChatFile } from '@/lib/chat-file-preview';
import type { AgentRemoteDelivery } from '@/packages/contracts/agent';
import type { AgentVerificationGap } from '@/packages/contracts/agent-plan';
import type { ChatFile } from '@/lib/client-history';

type Props = {
  deliverable?: string;
  remoteDelivery?: AgentRemoteDelivery;
  files?: readonly ChatFile[];
  hasApproval?: boolean;
  verificationGap?: AgentVerificationGap;
};

export default function AgentDeliveryBadge({ deliverable, files, hasApproval, verificationGap, remoteDelivery }: Props) {
  if (verificationGap && !hasApproval) {
    const draft = ['image_review', 'visual_review', 'html_runtime'].includes(verificationGap);
    return <small className="message-needs-input-badge">{draft ? '候选稿 · 尚未通过验收' : '验收未通过'}</small>;
  }
  if (remoteDelivery === 'link_only' && !verificationGap) {
    return <small className="message-needs-input-badge">已核对远端链接 · 内容待验收</small>;
  }
  if (remoteDelivery === 'unverified') return null;
  if (files?.some(isVideoChatFile)) return <small className="message-deliverable-badge video">交付：视频文件</small>;
  if (hasApproval || !deliverable) return null;
  return (
    <small className={`message-deliverable-badge ${deliverable.toLowerCase()}`}>
      交付：{agentDeliverableLabel(deliverable)}
    </small>
  );
}
