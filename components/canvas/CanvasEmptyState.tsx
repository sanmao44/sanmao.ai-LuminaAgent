"use client";

import WorkspaceIcon from "@/components/WorkspaceIcon";
import WorkspaceEmptyArt from "@/components/WorkspaceEmptyArt";
import type { MouseEventHandler } from "react";
import type { WorkspaceSyncStatus } from "@/lib/workspace";
import { canvasSyncInfo, CanvasSyncAction } from "./CanvasSyncStatus";

export type CanvasEmptyStateProps = {
  visible: boolean;
  initialSync?: WorkspaceSyncStatus;
  onRetrySync: () => void;
  onContinueLocally: () => void;
  onImport: () => void;
  onOpenCreateMenu: (clientX: number, clientY: number) => void;
  onAskAgent: () => void;
};

export default function CanvasEmptyState({
  visible,
  initialSync,
  onRetrySync,
  onContinueLocally,
  onImport,
  onOpenCreateMenu,
  onAskAgent,
}: CanvasEmptyStateProps) {
  if (!visible) return null;

  const handleAction = (action: () => void): MouseEventHandler<HTMLButtonElement> => (event) => {
    event.stopPropagation();
    action();
  };

  if (initialSync && initialSync !== "synced") {
    const { issue } = canvasSyncInfo(initialSync);
    return (
      <section className="canvas-empty-state" aria-labelledby="canvas-sync-title">
        <div className="canvas-sync-intro">
          <div role="status">
            <span className="canvas-sync-symbol" aria-hidden="true">
              <WorkspaceIcon name={issue ? "failed" : "rotate"} size={24} />
            </span>
            <h2 id="canvas-sync-title">{issue ? "尚未同步主机工作区" : "正在读取主机工作区…"}</h2>
            <p>{issue || "首次加载可能需要一点时间，画布会在同步后显示。"}</p>
          </div>
          {issue && (
            <div className="canvas-sync-options">
              <CanvasSyncAction status={initialSync} onRetry={onRetrySync} />
              <button type="button" className="canvas-sync-action secondary" onClick={handleAction(onContinueLocally)}>先用本地画布</button>
            </div>
          )}
        </div>
      </section>
    );
  }

  const handleOpenCreateMenu: MouseEventHandler<HTMLButtonElement> = (event) => {
    event.stopPropagation();
    onOpenCreateMenu(event.clientX, event.clientY);
  };

  return (
    <section className="canvas-empty-state" role="region" aria-labelledby="canvas-empty-state-title">
      <div className="canvas-empty-state-panel">
        <WorkspaceEmptyArt kind="canvas" />
        <h2 id="canvas-empty-state-title">从一个节点开始</h2>
        <p>导入素材、创建节点，或让 Agent 帮你起稿。</p>
        <div className="canvas-empty-state-actions" role="group" aria-label="画布开始方式">
          <button type="button" className="canvas-empty-state-action is-primary" onClick={handleAction(onImport)}>
            <span className="canvas-empty-state-action-icon" aria-hidden="true"><WorkspaceIcon name="upload" size={18} /></span>
            <span>导入素材</span>
          </button>
          <button type="button" className="canvas-empty-state-action" onClick={handleOpenCreateMenu}>
            <span className="canvas-empty-state-action-icon" aria-hidden="true"><WorkspaceIcon name="plus" size={18} /></span>
            <span>创建节点</span>
          </button>
          <button type="button" className="canvas-empty-state-action" onClick={handleAction(onAskAgent)}>
            <span className="canvas-empty-state-action-icon" aria-hidden="true"><WorkspaceIcon name="agent" size={18} /></span>
            <span>让 Agent 起稿</span>
          </button>
        </div>
      </div>
    </section>
  );
}
