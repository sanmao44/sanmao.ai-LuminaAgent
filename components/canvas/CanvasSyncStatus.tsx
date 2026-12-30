"use client";

import WorkspaceIcon from "@/components/WorkspaceIcon";
import { WorkspaceReauthButton } from "@/components/WorkspaceLogin";
import type { WorkspaceSyncStatus } from "@/lib/workspace";

const labels: Record<WorkspaceSyncStatus, string> = {
  idle: "待同步", syncing: "同步中…", synced: "已同步", offline: "离线待同步",
  conflict: "同步冲突", error: "同步失败", unauthorized: "需重新登录",
};

const issues: Partial<Record<WorkspaceSyncStatus, string>> = {
  offline: "无法连接主机。请确认主机正在运行，且两台设备在同一网络。",
  error: "工作区同步失败。系统会自动重试，请先保留此页面。",
  conflict: "其他窗口也修改了工作区。请暂停编辑，等待自动重试。",
  unauthorized: "登录已失效。重新登录后会继续同步，不必刷新页面。",
};

export function canvasSyncInfo(status: WorkspaceSyncStatus) {
  return { label: labels[status], issue: issues[status] };
}

export function CanvasSyncAction({ status, onRetry }: { status: WorkspaceSyncStatus; onRetry: () => void }) {
  if (status === "unauthorized") {
    return <WorkspaceReauthButton className="canvas-sync-action" onRetry={onRetry} />;
  }
  if (!issues[status]) return null;
  return (
    <button type="button" className="canvas-sync-action" onClick={(event) => { event.stopPropagation(); onRetry(); }}>
      <WorkspaceIcon name="rotate" size={15} />立即重试
    </button>
  );
}

export function CanvasProjectSync({ status, onRetry, localLabel }: {
  status: WorkspaceSyncStatus; onRetry: () => void; localLabel: string;
}) {
  const { label, issue } = canvasSyncInfo(status);
  return (
    <div className="canvas-project-sync">
      <div role="status">
        <span>{localLabel} · <strong className={issue ? "has-issue" : undefined}>{label}</strong></span>
        <span>主机：{typeof window !== "undefined" && window.location.host}</span>
        {issue && <span>{issue}</span>}
      </div>
      <CanvasSyncAction status={status} onRetry={onRetry} />
    </div>
  );
}
