"use client";

import type { ReactNode } from "react";
import { workspaceSymbols } from "@/components/WorkspaceIcon";
import AgentOrb from "@/components/AgentOrb";

export default function CanvasActionIcon({ name }: { name: string }) {
  const svg = (children: ReactNode) => (
    <svg
      viewBox="0 0 24 24"
      className="workspace-icon"
      width="16"
      height="16"
      data-icon={name}
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.8}
    >
      {children}
    </svg>
  );
  switch (name) {
    case "edit":
      return svg(workspaceSymbols.edit);
    case "palette":
      return svg(<><path d="M12 4.5a7.5 7.5 0 0 0 0 15h1.4a1.6 1.6 0 0 0 0-3.2h-.9a1.5 1.5 0 0 1 0-3h2.8a4.6 4.6 0 0 0 4.6-4.6A7.5 7.5 0 0 0 12 4.5Z" /><circle cx="8.2" cy="10" r="1" fill="currentColor" stroke="none" /><circle cx="11" cy="7.8" r="1" fill="currentColor" stroke="none" /><circle cx="14.4" cy="7.8" r="1" fill="currentColor" stroke="none" /><circle cx="17" cy="10" r="1" fill="currentColor" stroke="none" /></>);
    case "image-operations":
      return svg(workspaceSymbols.adjust);
    case "more":
      return svg(workspaceSymbols.more);
    case "delete":
      return svg(workspaceSymbols.trash);
    case "mask":
      return svg(workspaceSymbols.mask);
    case "upscale":
    case "↗":
      return svg(workspaceSymbols.upscale);
    case "reference":
      return svg(workspaceSymbols.link);
    case "download":
      return svg(workspaceSymbols.download);
    case "asset":
      return svg(workspaceSymbols.assets);
    case "play":
      return svg(workspaceSymbols.play);
    case "retry":
      return svg(workspaceSymbols.retry);
    case "image":
      return svg(workspaceSymbols.image);
    case "agent":
      return <AgentOrb state="idle" size={15} label="" />;
    case "preview":
      return svg(workspaceSymbols.preview);
    case "reverse-prompt":
      return svg(<><path d="M5 6.5h14v11H5z" /><path d="m8 14 2.2-2.3 2 1.8 2.1-2.5 2.7 3" /><path d="M8 9h.01" /><path d="M18.5 4.5v4M16.5 6.5h4" /></>);
    case "copy":
    case "⧉":
      return svg(workspaceSymbols.copy);
    case "duplicate":
      return svg(<><rect x="8" y="8" width="13" height="13" rx="3" /><path d="M15 5a2 2 0 0 0-2-2H6a3 3 0 0 0-3 3v7a2 2 0 0 0 2 2M11.5 14.5h6m-3-3v6" /></>);
    case "arrange":
      return svg(<><rect x="4" y="5" width="6" height="6" rx="1" /><rect x="14" y="13" width="6" height="6" rx="1" /><path d="m10 8 4 4M14 8h-4v4" /></>);
    case "focus":
      return svg(<><path d="M8 4H5a1 1 0 0 0-1 1v3M16 4h3a1 1 0 0 1 1 1v3M8 20H5a1 1 0 0 1-1-1v-3M16 20h3a1 1 0 0 0 1-1v-3" /><rect x="8" y="8" width="8" height="8" rx="1" /></>);
    case "ungroup":
      return svg(<><rect x="4" y="5" width="6" height="6" rx="1" /><rect x="14" y="13" width="6" height="6" rx="1" /><path d="M10 8h4v4" /></>);
    case "group-actions":
      return svg(<><rect x="4" y="5" width="7" height="7" rx="1.5" /><rect x="13" y="12" width="7" height="7" rx="1.5" /><path d="m10 12 3 0M12 10v4" /></>);
    case "layer":
      return svg(<><path d="m4 8 8-4 8 4-8 4-8-4Z" /><path d="m4 12 8 4 8-4M4 16l8 4 8-4" /></>);
    case "bring-to-front":
    case "⇈":
      return svg(<path d="M4 4h16M12 20V8m-5 5 5-5 5 5" />);
    case "bring-to-back":
    case "⇊":
      return svg(<path d="M4 20h16M12 4v12m-5-5 5 5 5-5" />);
    case "raise":
    case "↑":
      return svg(<><path d="M12 19V5M7 10l5-5 5 5" /></>);
    case "lower":
    case "↓":
      return svg(<><path d="M12 5v14M7 14l5 5 5-5" /></>);
    case "compose":
      return svg(<><rect x="4" y="4" width="7" height="7" rx="1" /><rect x="13" y="4" width="7" height="7" rx="1" /><rect x="4" y="13" width="7" height="7" rx="1" /><rect x="13" y="13" width="7" height="7" rx="1" /></>);
    case "one-take":
      return svg(<><path d="M5 7.5h14v9H5z" /><path d="m10 10 4 2-4 2v-4ZM7 5v2M17 5v2" /></>);
    case "cinematic":
      return svg(<><path d="M4.5 7.5h15v9h-15z" /><path d="M8 5.5v2M12 5.5v2M16 5.5v2M8 16.5v2M12 16.5v2M16 16.5v2" /><path d="m10 10 4 2-4 2v-4Z" fill="currentColor" stroke="none" /></>);
    case "depth":
      return svg(<><path d="M4 6h16M4 12h16M4 18h16" /><circle cx="8" cy="6" r="1.5" fill="currentColor" stroke="none" /><circle cx="15" cy="12" r="1.5" fill="currentColor" stroke="none" /><circle cx="11" cy="18" r="1.5" fill="currentColor" stroke="none" /></>);
    case "angle":
      return svg(<><path d="m12 4 2.3 5.7L20 12l-5.7 2.3L12 20l-2.3-5.7L4 12l5.7-2.3L12 4Z" /><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" /></>);
    case "image-node":
      return svg(workspaceSymbols.image);
    case "video-node":
      return svg(workspaceSymbols.video);
    case "audio-node":
      return svg(workspaceSymbols.audio);
    case "video-editor":
      return svg(workspaceSymbols.cut);
    case "clone":
      return svg(<><rect x="4" y="7" width="12" height="12" rx="2.5" /><path d="M8 7V5.5A1.5 1.5 0 0 1 9.5 4H18a2 2 0 0 1 2 2v8.5a1.5 1.5 0 0 1-1.5 1.5H16" /><path d="m18 2 .7 1.8 1.8.7-1.8.7L18 7l-.7-1.8-1.8-.7 1.8-.7L18 2Z" /></>);
    case "text-node":
      return svg(<><rect x="4" y="4.5" width="16" height="15" rx="3" /><path d="M8 9h8M8 12.5h5M8 16h7" /><path d="M17 14.5v4M15 16.5h4" /></>);
    case "three-d":
      return svg(workspaceSymbols.cube);
    case "workflow-image":
      return svg(<><rect x="3.5" y="5" width="15" height="14" rx="2.5" /><circle cx="8" cy="9" r="1.2" /><path d="m5.5 16 3.7-3.7 2.5 2.4 2-2 2.8 2.8M19 3.5l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8.8-2.1Z" /></>);
    case "workflow-video":
      return svg(<><rect x="3.5" y="5" width="16" height="14" rx="2.5" /><path d="m10 9 5 3-5 3V9Z" fill="currentColor" stroke="none" /><path d="m19.5 3 .6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6.6-1.5Z" /></>);
    case "upload":
    case "⇧":
      return svg(workspaceSymbols.upload);
    case "add-node":
    case "＋":
      return svg(<><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M12 8v8M8 12h8" /></>);
    case "paste":
    case "⌘":
      return svg(<><path d="M9 5.5H6.5A1.5 1.5 0 0 0 5 7v12a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19V7a1.5 1.5 0 0 0-1.5-1.5H15" /><rect x="9" y="3.5" width="6" height="4" rx="1.5" /><path d="M9 12h6M9 15.5h4" /></>);
    case "undo":
    case "↶":
      return svg(workspaceSymbols.undo);
    case "redo":
    case "↷":
      return svg(workspaceSymbols.redo);
    case "arrange-grid":
    case "⌗":
      return svg(<><rect x="4" y="5" width="6" height="5" rx="1.3" /><rect x="14" y="5" width="6" height="5" rx="1.3" /><rect x="4" y="14" width="6" height="5" rx="1.3" /><rect x="14" y="14" width="6" height="5" rx="1.3" /><path d="M12 4v16" opacity=".45" /></>);
    case "fit":
    case "⛶":
      return svg(<><path d="M8 4H5a1 1 0 0 0-1 1v3M16 4h3a1 1 0 0 1 1 1v3M8 20H5a1 1 0 0 1-1-1v-3M16 20h3a1 1 0 0 0 1-1v-3" /><rect x="8.5" y="8.5" width="7" height="7" rx="1.5" /></>);
    case "clean":
    case "⌫":
      return svg(<><path d="m4 16 8.6-8.6 4 4L8 20H4v-4Z" /><path d="m13.5 6.5 2-2a2 2 0 0 1 2.8 0l1.2 1.2a2 2 0 0 1 0 2.8l-2 2" /><path d="m4 20 2-2M18.5 15l.5 1.5 1.5.5-1.5.5-.5 1.5-.5-1.5-1.5-.5 1.5-.5.5-1.5Z" /></>);
    case "chevron-right":
      return svg(workspaceSymbols.right);
    case "close":
    case "×":
      return svg(workspaceSymbols.close);
    default:
      return <>{name}</>;
  }
}

