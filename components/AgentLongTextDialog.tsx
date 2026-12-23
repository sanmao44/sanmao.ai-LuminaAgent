"use client";

import { useRef, useState, type ReactNode } from "react";

type AgentLongTextDialogProps = {
  id: string;
  title: string;
  content: string;
  children: ReactNode;
  onClose: () => void;
  onNotify?: (message: string) => void;
};

async function copyText(text: string, container: HTMLElement) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  container.appendChild(textarea);
  try {
    textarea.select();
    if (!document.execCommand("copy")) throw new Error("copy failed");
  } finally {
    textarea.remove();
  }
}

export default function AgentLongTextDialog({ id, title, content, children, onClose, onNotify }: AgentLongTextDialogProps) {
  const section = useRef<HTMLElement>(null);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    const container = section.current;
    if (!container) return;
    try {
      await copyText(content, container);
      setCopyStatus("copied");
      onNotify?.("已复制全文");
    } catch {
      setCopyStatus("failed");
    }
  }

  return (
    <section
      ref={section}
      id={id}
      className="agent-long-text-inline"
      aria-label={title}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="agent-long-text-inline-actions">
        <button type="button" onClick={() => void copy()}>
          {copyStatus === "copied" ? "已复制" : copyStatus === "failed" ? "复制失败，重试" : "复制全文"}
        </button>
      </div>
      {children}
      <button type="button" className="assistant-markdown-toggle" onClick={onClose}>收起全文</button>
    </section>
  );
}
