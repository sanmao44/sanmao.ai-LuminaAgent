"use client";

import { useId, useRef, useState } from "react";
import { previewAgentLongPaste } from "@/lib/agent/long-paste";
import AgentLongTextDialog from "./AgentLongTextDialog";

type AgentLongTextMessageProps = {
  text: string;
  onNotify?: (message: string) => void;
};

export default function AgentLongTextMessage({ text, onNotify }: AgentLongTextMessageProps) {
  const [open, setOpen] = useState(false);
  const fullTextId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  function collapse() {
    setOpen(false);
    toggle.current?.focus();
  }
  return (
    <>
      <button
        ref={toggle}
        type="button"
        className="agent-long-text-message-preview"
        aria-expanded={open}
        aria-controls={open ? fullTextId : undefined}
        aria-label={open ? "收起长文本" : "展开长文本全文"}
        onClick={() => open ? collapse() : setOpen(true)}
      >
        {!open && <span className="agent-long-text-message-preview-copy">{previewAgentLongPaste(text, 120)}</span>}
        <span className="agent-long-text-message-preview-hint">{open ? "收起全文" : `查看全文 · ${text.length.toLocaleString()} 字`}</span>
      </button>
      {open && (
        <AgentLongTextDialog id={fullTextId} title="你的长文本" content={text} onClose={collapse} onNotify={onNotify}>
          <pre className="agent-long-text-inline-plain">{text}</pre>
        </AgentLongTextDialog>
      )}
    </>
  );
}
