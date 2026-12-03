import { agentDeliverableLabel } from '@/lib/agent-intent';
import { isVideoChatFile } from '@/lib/chat-file-preview';
import type { ChatFile } from '@/lib/client-history';

type Props = {
  deliverable?: string;
  files?: readonly ChatFile[];
  hasApproval?: boolean;
};

export default function AgentDeliveryBadge({ deliverable, files, hasApproval }: Props) {
  if (files?.some(isVideoChatFile)) return <small className="message-deliverable-badge video">交付：视频文件</small>;
  if (hasApproval || !deliverable) return null;
  return (
    <small className={`message-deliverable-badge ${deliverable.toLowerCase()}`}>
      交付：{agentDeliverableLabel(deliverable)}
    </small>
  );
}
