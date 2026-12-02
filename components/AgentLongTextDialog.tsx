"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";

type AgentLongTextDialogProps = {
  open: boolean;
  title: string;
  content: string;
  children: ReactNode;
  onClose: () => void;
  onNotify?: (message: string) => void;
};

async function copyText(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("copy failed");
}

export default function AgentLongTextDialog({ open, title, content, children, onClose, onNotify }: AgentLongTextDialogProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState(false);
  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    setCopied(false);
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div
      className="agent-long-text-dialog-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="agent-long-text-dialog" role="dialog" aria-modal="true" aria-labelledby="agent-long-text-dialog-title">
        <header className="agent-long-text-dialog-head">
          <div>
            <h2 id="agent-long-text-dialog-title">{title}</h2>
            <small>{content.length.toLocaleString()} 字符</small>
          </div>
          <div className="agent-long-text-dialog-actions">
            <button
              type="button"
              onClick={() => void copyText(content).then(() => {
                setCopied(true);
                onNotify?.("已复制全文");
              }).catch(() => onNotify?.("复制失败，请检查剪贴板权限"))}
            >
              {copied ? "已复制" : "复制全文"}
            </button>
            <button ref={closeRef} type="button" aria-label="关闭全文" onClick={onClose}>×</button>
          </div>
        </header>
        <div className="agent-long-text-dialog-body">{children}</div>
      </section>
    </div>,
    document.body,
  );
}
