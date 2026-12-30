"use client";

import WorkspaceIcon from "@/components/WorkspaceIcon";
import { useEffect, useRef, useState } from "react";
import AgentOrb, { busyOrbState } from "@/components/AgentOrb";
import type { CanvasProject } from "@/lib/canvas/types";
import type { CreativeProjectBrief } from "@/packages/contracts/creative";
import type { CreativeProjectVersion } from "@/lib/creative-projects";
import type { WorkspaceSyncStatus } from "@/lib/workspace";
import type { ProjectVisualReference } from "@/lib/canvas/project-visual-references";
import CanvasProjectBriefEditor from "./CanvasProjectBriefEditor";
import { canvasSyncInfo, CanvasProjectSync } from "./CanvasSyncStatus";
import "@/components/canvas/CanvasProjectBriefEditor.css";
import "./CanvasSyncStatus.css";

export type CanvasPanel = "assets" | "activity" | "settings" | "shortcuts";

export type CanvasWorkspaceHeaderProps = {
  collaboration?: React.ReactNode;
  currentProject?: CanvasProject; projects: CanvasProject[]; activeProjectId: string; projectMenuOpen: boolean; onProjectMenuOpenChange: (open: boolean) => void;
  topbarCollapsed: boolean; onToggleTopbar: () => void; canUndo: boolean; canRedo: boolean; onNavigateHome: () => void; onUndo: () => void; onRedo: () => void;
  snapEnabled: boolean; onToggleSnap: () => void; onOpenFilePicker: () => void; activePanel: CanvasPanel | null; onTogglePanel: (panel: CanvasPanel) => void;
  onToggleAssetLibrary: () => void; agentDockOpen: boolean; agentDockBusy: boolean; onToggleAgentDock: () => void; theme: "light" | "dark"; onToggleTheme: () => void;
  saving: boolean; saveError: boolean; workspaceSyncStatus: WorkspaceSyncStatus; onRetrySync: () => void; onOpenProject: (projectId: string) => void; onNewProject: () => void; onSaveProjectVersion: () => void;
  projectVersions: CreativeProjectVersion[]; onRestoreProjectVersion: (versionId: string) => void; onDeleteProjectVersion: (versionId: string) => void; onDeleteProject: (projectId: string) => void;
  onSaveProjectName: (projectId: string, name: string) => boolean | Promise<boolean>;
  projectBrief?: CreativeProjectBrief | null; onSaveProjectBrief: (brief: CreativeProjectBrief) => boolean | Promise<boolean>;
  projectReferenceAssetIds?: readonly string[]; projectReferenceAssets?: readonly ProjectVisualReference[]; onRemoveProjectReference?: (assetId: string) => void | Promise<void>;
};

export default function CanvasWorkspaceHeader({collaboration, currentProject, projects, activeProjectId, projectMenuOpen, onProjectMenuOpenChange, topbarCollapsed, onToggleTopbar, canUndo, canRedo, onNavigateHome, onUndo, onRedo, snapEnabled, onToggleSnap, onOpenFilePicker, activePanel, onTogglePanel, onToggleAssetLibrary, agentDockOpen, agentDockBusy, onToggleAgentDock, theme, onToggleTheme, saving, saveError, workspaceSyncStatus, onRetrySync, onOpenProject, onNewProject, onSaveProjectVersion, projectVersions, onRestoreProjectVersion, onDeleteProjectVersion, onDeleteProject, onSaveProjectName, projectBrief, onSaveProjectBrief, projectReferenceAssetIds, projectReferenceAssets, onRemoveProjectReference}: CanvasWorkspaceHeaderProps) {
  const { label: syncLabel, issue: syncIssue } = canvasSyncInfo(workspaceSyncStatus);
  const localLabel = saving ? "保存中…" : saveError ? "保存失败" : "已存本地";
  const [projectRenameId, setProjectRenameId] = useState<string | null>(null);
  const [projectRenameValue, setProjectRenameValue] = useState("");
  const [projectQuery, setProjectQuery] = useState("");
  const [projectActionsOpen, setProjectActionsOpen] = useState(false);
  const projectPopoverRef = useRef<HTMLDivElement>(null);
  const projectTriggerRef = useRef<HTMLButtonElement>(null);
  const projectSearchRef = useRef<HTMLInputElement>(null);
  const projectSearchVisible = projects.length > 4;
  const projectSearchTerm = projectQuery.trim().toLocaleLowerCase();
  const visibleProjects = projectSearchTerm
    ? projects.filter((project) => project.name.toLocaleLowerCase().includes(projectSearchTerm))
    : projects;

  const closeProjectMenu = () => {
    setProjectActionsOpen(false);
    setProjectQuery("");
    setProjectRenameId(null);
    onProjectMenuOpenChange(false);
    window.requestAnimationFrame(() => projectTriggerRef.current?.focus());
  };

  useEffect(() => {
    if (!projectMenuOpen) {
      setProjectQuery("");
      setProjectActionsOpen(false);
      setProjectRenameId(null);
      return;
    }
  }, [projectMenuOpen]);

  useEffect(() => {
    if (!projectMenuOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && projectPopoverRef.current?.contains(target)) return;
      if (target instanceof Node && projectTriggerRef.current?.contains(target)) return;
      closeProjectMenu();
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // The nested login dialog owns Escape before its parent project menu.
      if (event.target instanceof Element && event.target.closest("dialog[open]")) return;
      event.preventDefault();
      closeProjectMenu();
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    window.requestAnimationFrame(() => {
      if (projectSearchVisible) projectSearchRef.current?.focus();
    });
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [onProjectMenuOpenChange, projectMenuOpen, projectSearchVisible]);
  const saveProjectName = () => {
    if (!projectRenameId) return;
    const result = onSaveProjectName(projectRenameId, projectRenameValue);
    if (typeof result === "boolean") {
      if (result) setProjectRenameId(null);
      return;
    }
    void result.then((saved) => {
      if (saved) setProjectRenameId(null);
    });
  };
  return (<>
      <header className={`canvas-topbar ${topbarCollapsed ? "collapsed" : ""}`}>
        <div className="canvas-topbar-main">
          <button
            type="button"
            className={`canvas-brand ${projectMenuOpen ? "open" : ""}`}
            ref={projectTriggerRef}
            aria-haspopup="dialog"
            aria-expanded={projectMenuOpen}
            aria-label={`编辑画布：${currentProject?.name || "无限画布"}，${syncLabel}，点击切换画布项目或查看同步状态`}
            title={syncIssue ? `${syncIssue} 点击查看同步状态` : "编辑画布 · 点击切换或新建画布"}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              if (projectMenuOpen) closeProjectMenu();
              else onProjectMenuOpenChange(true);
            }}
          >
            <span className="canvas-logo-mark">
              <img src="/brand-mark.png" alt="" />
            </span>
            <span className="canvas-brand-copy">
              <b>SANMAO.AI</b>
              <small className="canvas-brand-workspace">
                <span className={`canvas-brand-workspace-label${syncIssue ? " has-issue" : ""}`}>{syncIssue ? syncLabel : "编辑画布"}</span>
                <span className="canvas-brand-workspace-divider" aria-hidden="true">·</span>
                <span className="canvas-brand-project-name">{currentProject?.name || "无限画布"}</span>
              </small>
            </span>
            <span className={`canvas-brand-chevron ${projectMenuOpen ? "open" : ""}`} aria-hidden="true">
              <WorkspaceIcon name="chevron" size={18} />
            </span>
          </button>
          <button
            type="button"
            className="canvas-soft-button canvas-home-button"
            aria-label="返回主界面"
            onClick={() => onNavigateHome()}
          >
            <span className="canvas-home-icon" aria-hidden="true">
              <WorkspaceIcon name="leftArrow" size={16} />
            </span>
            <span className="canvas-home-label">主界面</span>
          </button>
          {collaboration}
          <span className="canvas-separator" />
          <button
            type="button"
            className="canvas-icon-button"
            aria-label="撤销"
            title="撤销"
            onClick={onUndo}
            disabled={!canUndo}
          >
            <WorkspaceIcon name="undo" size={18} />
          </button>
          <button
            type="button"
            className="canvas-icon-button"
            aria-label="重做"
            title="重做"
            onClick={onRedo}
            disabled={!canRedo}
          >
            <WorkspaceIcon name="redo" size={18} />
          </button>
          <button
            type="button"
            className={`canvas-soft-button canvas-snap-button ${snapEnabled ? "active" : ""}`}
            aria-pressed={snapEnabled}
            aria-label={`节点吸附${snapEnabled ? "已开启" : "已关闭"}`}
            title={`${snapEnabled ? "关闭" : "开启"}节点吸附：拖动节点时自动对齐边缘和中心线`}
            onClick={onToggleSnap}
          >
            <WorkspaceIcon name="snap" size={16} /> 吸附 {snapEnabled ? "开" : "关"}
          </button>
          <span className="canvas-separator" />
          <button
            type="button"
            className="canvas-soft-button canvas-import-button"
            onClick={onOpenFilePicker}
          >
            <WorkspaceIcon name="upload" size={16} /> 导入素材
          </button>
          {!topbarCollapsed && <button
            type="button"
            className={`canvas-soft-button canvas-shortcuts-button ${activePanel === "shortcuts" ? "active" : ""}`}
            onClick={() => onTogglePanel("shortcuts")}
          >
            <WorkspaceIcon name="keyboard" size={16} /> 快捷键
          </button>}
          {!topbarCollapsed && <button
            type="button"
            className={`canvas-soft-button canvas-settings-button ${activePanel === "settings" ? "active" : ""}`}
            onClick={() => onTogglePanel("settings")}
          >
            <WorkspaceIcon name="settings" size={16} /> 设置
          </button>}
          {!topbarCollapsed && <>
          <button
            type="button"
            className={`canvas-soft-button canvas-panel-button canvas-assets-button ${activePanel === "assets" ? "active" : ""}`}
            aria-keyshortcuts="A"
            title="资产库（A）"
            onClick={onToggleAssetLibrary}
          >
            <WorkspaceIcon name="assets" size={16} /> 资产
          </button>
          <button
            type="button"
            className={`canvas-soft-button canvas-panel-button canvas-activity-button ${activePanel === "activity" ? "active" : ""}`}
            aria-label="打开项目工作台"
            title="项目进度、生成任务和活动记录"
            onClick={() => onTogglePanel("activity")}
          >
            <WorkspaceIcon name="folder" size={16} /> 项目
          </button>
          <button
            type="button"
            className={`canvas-soft-button canvas-panel-button canvas-agent-button ${agentDockOpen ? "active" : ""}${agentDockBusy ? " is-busy" : ""}`}
            aria-pressed={agentDockOpen}
            aria-keyshortcuts="Control+K"
            title={agentDockBusy ? "Agent 正在生成，点开面板查看或停止" : "Agent 助手：右侧面板，可读取选中节点并生成到画布（Ctrl/Cmd + K）"}
            onClick={onToggleAgentDock}
          >
            <AgentOrb state={busyOrbState(agentDockBusy)} size={16} label="" />
            Agent
            {agentDockBusy ? <i aria-hidden="true" /> : null}
          </button>
          </>}
          {!topbarCollapsed && <button
            type="button"
            className="canvas-soft-button canvas-theme-button"
            onClick={onToggleTheme}
            aria-label={theme === "light" ? "切换深色界面" : "切换浅色界面"}
            title={theme === "light" ? "切换深色界面" : "切换浅色界面"}
          >
            <WorkspaceIcon name={theme === "light" ? "moon" : "sun"} size={16} /> {theme === "light" ? "深色" : "浅色"}
          </button>}
          <div className="canvas-topbar-spacer" />
          <span
            className={`canvas-save-state ${saving ? "saving" : saveError ? "error" : ""}`}
          >
            <i />
            {localLabel}
          </span>
          <span className={`canvas-workspace-sync-state ${workspaceSyncStatus}`} title={syncIssue || "与主机共享工作区的同步状态"}>
            <i />
            {syncLabel}
          </span>
        </div>
        <button
          type="button"
          className="canvas-topbar-toggle"
          aria-label={topbarCollapsed ? "展开顶部工具栏" : "收起顶部工具栏"}
          title={topbarCollapsed ? "展开顶部工具栏" : "收起顶部工具栏"}
          onClick={onToggleTopbar}
        >
          <span className="canvas-topbar-toggle-icon" aria-hidden="true"><WorkspaceIcon name={topbarCollapsed ? "chevron" : "up"} size={16} /></span>
          <span>{topbarCollapsed ? "展开工具栏" : "收起"}</span>
        </button>
      </header>
      {projectMenuOpen && (
        <div className="canvas-project-popover-wrap">
          <div
            ref={projectPopoverRef}
            className="canvas-project-popover"
            role="dialog"
            aria-label="画布项目管理"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="canvas-popover-title">
              <strong>我的画布项目</strong>
              <small>{projects.length} 个项目 · 当前：{currentProject?.name || "无限画布"}</small>
            </div>
            <CanvasProjectSync status={workspaceSyncStatus} onRetry={onRetrySync} localLabel={localLabel} />
            {projectSearchVisible && (
              <label className="canvas-project-search">
                <span aria-hidden="true"><WorkspaceIcon name="search" size={16} /></span>
                <input
                  ref={projectSearchRef}
                  value={projectQuery}
                  aria-label="搜索项目"
                  placeholder="搜索项目名称…"
                  onChange={(event) => setProjectQuery(event.target.value)}
                />
                {projectQuery && <button type="button" aria-label="清空项目搜索" onClick={() => setProjectQuery("")}><WorkspaceIcon name="close" size={14} /></button>}
              </label>
            )}
            <div className="canvas-project-section-title">切换项目</div>
            <div className="canvas-project-list">
              {visibleProjects.map((project) => (
                <div
                  className={`canvas-project-row ${project.id === activeProjectId ? "active" : ""}`}
                  key={project.id}
                >
                  <button
                    type="button"
                    aria-current={project.id === activeProjectId ? "true" : undefined}
                    onClick={() => onOpenProject(project.id)}
                  >
                    <span className="canvas-project-dot"><WorkspaceIcon name="canvas" size={15} /></span>
                    <span className="canvas-project-row-copy">
                      <b>{project.name}</b>
                      <small>{new Date(project.updatedAt).toLocaleDateString("zh-CN")}</small>
                    </span>
                    {project.id === activeProjectId && <WorkspaceIcon name="check" size={15} />}
                  </button>
                </div>
              ))}
              {!visibleProjects.length && <div className="canvas-project-empty">没有匹配的项目</div>}
            </div>
            <div className="canvas-project-versions">
              <div className="canvas-project-section-title">版本与创作设定</div>
              <div className="canvas-project-versions-head">
                <span>项目版本</span>
                <button type="button" onClick={onSaveProjectVersion} disabled={!currentProject}>保存当前版本</button>
              </div>
              {projectVersions.length ? (
                <div className="canvas-project-version-list">
                  {projectVersions.slice().reverse().map((version) => (
                    <div className="canvas-project-version-row" key={version.id}>
                      <button
                        type="button"
                        className="canvas-project-version-restore"
                        onClick={() => onRestoreProjectVersion(version.id)}
                      >
                        <b>{version.label}</b>
                        <small>{new Date(version.createdAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}</small>
                      </button>
                      <button
                        type="button"
                        className="canvas-project-version-delete"
                        aria-label={`删除 ${version.label}`}
                        title={`删除 ${version.label}`}
                        onClick={() => onDeleteProjectVersion(version.id)}
                      >
                        <span aria-hidden="true"><WorkspaceIcon name="close" size={14} /></span>
                      </button>
                    </div>
                  ))}
                </div>
              ) : <small className="canvas-project-versions-empty">保存后可从这里恢复项目版本</small>}
            </div>
            <CanvasProjectBriefEditor brief={projectBrief} referenceAssetIds={projectReferenceAssetIds} referenceAssets={projectReferenceAssets} onRemoveReference={onRemoveProjectReference} onSave={onSaveProjectBrief} />
            <div className="canvas-project-footer" role="group" aria-label="项目操作">
              <div className="canvas-popover-actions">
                <button type="button" className="canvas-project-primary-action" onClick={onNewProject}><WorkspaceIcon name="plus" size={16} /> 新建画布</button>
                <button
                  type="button"
                  disabled={!currentProject}
                  onClick={() => {
                    if (!currentProject) return;
                    setProjectRenameValue(currentProject.name);
                    setProjectRenameId(currentProject.id);
                    setProjectActionsOpen(false);
                  }}
                >
                  重命名
                </button>
                <button
                  type="button"
                  className="canvas-project-more"
                  aria-expanded={projectActionsOpen}
                  onClick={() => setProjectActionsOpen((value) => !value)}
                >
                  更多操作
                </button>
              </div>
              {projectActionsOpen && <div className="canvas-project-actions-menu">
                <button
                  type="button"
                  className="canvas-popover-danger"
                  onClick={() => {
                    if (activeProjectId) onDeleteProject(activeProjectId);
                    setProjectActionsOpen(false);
                  }}
                >
                  删除当前项目
                </button>
              </div>}
              {projectRenameId && (
                <div className="canvas-rename-row">
                  <input
                    value={projectRenameValue}
                    aria-label="画布名称"
                    maxLength={60}
                    onChange={(event) => setProjectRenameValue(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                      if (event.key === "Enter") { event.preventDefault(); void saveProjectName(); }
                      if (event.key === "Escape") setProjectRenameId(null);
                    }}
                    autoFocus
                  />
                  <button type="button" onClick={() => void saveProjectName()}>保存</button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
  </>);
}
