import WorkspaceIcon from "@/components/WorkspaceIcon";
import { previewAgentLongPaste } from "@/lib/agent/long-paste";

type Props = {
  text: string;
  onReveal: () => void;
  onRemove: () => void;
};

export default function AgentLongTextPasteCard({ text, onReveal, onRemove }: Props) {
  const preview = previewAgentLongPaste(text);
  return (
    <div className="agent-long-paste-card" role="group" aria-label="待发送长文本">
      <span className="agent-long-paste-icon" aria-hidden="true">TXT</span>
      <div className="agent-long-paste-content">
        <strong title={preview}>{preview || "长文本"}</strong>
        <div className="agent-long-paste-actions">
          <small>{text.length} 字符待发送</small>
          <button type="button" onClick={onReveal}>
            在文本框中显示 <span aria-hidden="true"><WorkspaceIcon name="right" size={13} /></span>
          </button>
        </div>
      </div>
      <button
        type="button"
        className="agent-long-paste-remove"
        onClick={onRemove}
        aria-label="移除长文本"
        title="移除长文本"
      >
        <WorkspaceIcon name="close" size={15} />
      </button>
    </div>
  );
}
