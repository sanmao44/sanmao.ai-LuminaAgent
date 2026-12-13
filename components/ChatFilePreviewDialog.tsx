"use client";

import WorkspaceIcon from "@/components/WorkspaceIcon";
import { useEffect, type ComponentType } from "react";
import { createPortal } from "react-dom";
import type { ChatFile } from "@/lib/client-history";
import { pdfChatFileUrl } from "@/lib/chat-file-preview";

export type ChatFilePreview = ChatFile & { label?: string };

type ChatFilePreviewDialogProps = {
  file: ChatFilePreview;
  Icon?: ComponentType<{ name: string; size?: number }>;
  onClose: () => void;
  zIndex?: number;
  /** The page owns file classification; keep the dialog presentation-only. */
  kind?: "video" | "pdf" | "html";
};

export function ChatFilePreviewPortal(props: ChatFilePreviewDialogProps) {
  const { onClose } = props;
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);
  return typeof document === "undefined" ? null : createPortal(<ChatFilePreviewDialog {...props} />, document.body);
}

export default function ChatFilePreviewDialog({ file, Icon, onClose, zIndex, kind = "html" }: ChatFilePreviewDialogProps) {
  const video = kind === "video";
  const pdf = kind === "pdf";
  const pdfUrl = pdf ? pdfChatFileUrl(file) : "";
  const pdfInlineUrl = pdf ? pdfChatFileUrl(file, true) : "";

  return (
    <div
      className="chat-file-preview-backdrop"
      role="presentation"
      style={zIndex === undefined ? undefined : { zIndex }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="chat-file-preview-modal" role="dialog" aria-modal="true" aria-labelledby="chat-file-preview-title">
        <header className="chat-file-preview-head">
          <div>
            <small>{file.label || (video ? "视频预览" : pdf ? "PDF 预览" : "HTML 预览")}</small>
            <h2 id="chat-file-preview-title" title={file.name}>{file.name}</h2>
          </div>
          <button type="button" className="chat-file-preview-close" onClick={onClose} aria-label="关闭预览" title="关闭预览">
            {Icon ? <Icon name="close" size={18} /> : <WorkspaceIcon name="close" size={18} />}
          </button>
        </header>
        <div className="chat-file-preview-stage">
          {video && file.downloadUrl ? (
            <video
              className="chat-file-preview-video"
              src={file.downloadUrl}
              controls
              playsInline
              preload="metadata"
              aria-label={`${file.name} 视频预览`}
            />
          ) : pdfInlineUrl ? (
            <iframe
              className="chat-file-preview-frame"
              title={`${file.name} PDF 预览`}
              src={pdfInlineUrl}
              loading="eager"
              referrerPolicy="no-referrer"
            />
          ) : file.content ? (
            <iframe
              className="chat-file-preview-frame"
              title={`${file.name} 预览`}
              srcDoc={file.content}
              sandbox="allow-scripts"
              allow="autoplay; fullscreen"
              loading="eager"
              referrerPolicy="no-referrer"
            />
          ) : (
            <p style={{ display: "grid", placeItems: "center", height: "100%", margin: 0, color: "var(--muted)", fontSize: 13 }}>
              正在生成预览…
            </p>
          )}
        </div>
        <footer className="chat-file-preview-foot">
          {pdfInlineUrl ? (
            <a className="secondary-action compact" href={pdfInlineUrl} target="_blank" rel="noopener noreferrer">
              在新标签页打开
            </a>
          ) : null}
          {pdfUrl ? <a className="secondary-action compact" href={pdfUrl} download={file.name}>
            {Icon ? <Icon name="download" size={14} /> : null}下载 PDF
          </a> : null}
          <button type="button" className="secondary-action compact" onClick={onClose}>关闭</button>
        </footer>
      </section>
    </div>
  );
}
