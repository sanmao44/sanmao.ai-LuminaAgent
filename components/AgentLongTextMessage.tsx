"use client";

import { useState } from "react";
import AgentLongTextDialog from "./AgentLongTextDialog";

function previewText(text: string, maxChars = 520, maxLines = 12) {
  const lines = text.replace(/\r/g, "").split("\n");
  const preview = lines.slice(0, maxLines).join("\n");
  if (preview.length <= maxChars && lines.length <= maxLines) return preview;
  return `${preview.slice(0, maxChars).trimEnd()}…`;
}

type AgentLongTextMessageProps = {
  text: string;
  onNotify?: (message: string) => void;
};

export default function AgentLongTextMessage({ text, onNotify }: AgentLongTextMessageProps) {
  const [open, setOpen] = useState(false);
  const preview = previewText(text);
  const openDialog = () => setOpen(true);
  return (
    <>
      <div
        className="agent-long-text-message-preview"
        role="button"
        tabIndex={0}
        aria-label="打开长文本全文"
        onClick={openDialog}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openDialog();
          }
        }}
      >
        <p className="agent-long-text-message-preview-copy">{preview}</p>
        <span className="agent-long-text-message-preview-hint">点击查看完整内容 · {text.length.toLocaleString()} 字</span>
      </div>
      <AgentLongTextDialog
        open={open}
        title="你的长文本"
        content={text}
        onClose={() => setOpen(false)}
        onNotify={onNotify}
      >
        <pre className="agent-long-text-dialog-plain">{text}</pre>
      </AgentLongTextDialog>
    </>
  );
}
