'use client';

import { useEffect, useRef, useState } from 'react';
import SelectMenu, { type SelectMenuOption } from '@/components/SelectMenu';
import type { AgentProjectAccessState, AgentProjectGrant } from '@/packages/contracts/project-command';
import type { AgentApprovalPolicy } from './agent-approval-policy';
import { useAgentProjectFilesystem } from './useAgentProjectFilesystem';
import AgentProjectWorktreeManager from './AgentProjectWorktreeManager';

const pickFolder = 'pick-local-project';
const refreshProjects = 'refresh-local-projects';
const noProject = '';
const folderName = (path: string) => path.split(/[\\/]/u).filter(Boolean).at(-1) || path;

const folderIcon = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M3 19V5h6l2 3h10v11Z" /></svg>;

export default function AgentProjectAccessControl({ directory, approvalPolicy = 'trusted', access, busy, projectGrant, refresh, changeProjectAccess, pickProjectDirectory, setProjectWriteAccess, removeProjectDirectory, onSelectDirectory, onPrepareIsolatedWorktree, onPrepareWorktreeAction }: {
  directory: string | null;
  approvalPolicy?: AgentApprovalPolicy;
  access: AgentProjectAccessState | null;
  busy: boolean;
  projectGrant: AgentProjectGrant | null;
  refresh: () => Promise<void>;
  changeProjectAccess: (directory: string | null) => Promise<unknown>;
  pickProjectDirectory: () => Promise<string | null>;
  setProjectWriteAccess: (directory: string, write: boolean) => Promise<unknown>;
  removeProjectDirectory: (directory: string) => Promise<unknown>;
  onSelectDirectory: (directory: string | null) => Promise<void>;
  onPrepareIsolatedWorktree?: () => void;
  onPrepareWorktreeAction?: (action: 'inspect' | 'cleanup', worktreeKey: string) => void;
}) {
  const panelRef = useRef<HTMLDetailsElement>(null);
  const worktreePanelRef = useRef<HTMLDetailsElement>(null);
  const [notice, setNotice] = useState('');
  const [working, setWorking] = useState(false);
  const [worktreeManagerOpen, setWorktreeManagerOpen] = useState(false);
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => {
      setNotice('');
      if (panelRef.current) panelRef.current.open = false;
    }, 5000);
    return () => clearTimeout(timeout);
  }, [notice]);
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!panel.open || !(event.target instanceof Node) || panel.contains(event.target)) return;
      const picker = panel.querySelector('.agent-project-select [aria-expanded="true"][aria-controls]');
      const listbox = picker && document.getElementById(picker.getAttribute('aria-controls') || '');
      if (!listbox?.contains(event.target)) panel.open = false;
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer, true);
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer, true);
  }, []);
  useEffect(() => {
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const panel = worktreePanelRef.current;
      if (!panel?.open || !(event.target instanceof Node) || panel.contains(event.target)) return;
      panel.open = false;
      setWorktreeManagerOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer, true);
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer, true);
  }, []);
  const available = access?.available === true;
  const projects = access?.projects ?? [];
  const missing = Boolean(directory && available && !projects.includes(directory));
  const projectAvailable = Boolean(directory && available && !missing && projects.includes(directory));
  const filesystem = useAgentProjectFilesystem(directory, projectAvailable);
  const activeGrant = projectGrant && projectGrant.directory === directory ? projectGrant : null;
  const fullAccessWrite = approvalPolicy === 'full' && projectAvailable;
  const projectWriteEnabled = fullAccessWrite || Boolean(directory && access?.writeProjects.includes(directory));
  const eligible = Boolean(directory && access?.commandProjects?.includes(directory));
  const permissionHint = activeGrant
    ? `点击恢复每次确认。授权 ${new Date(activeGrant.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} 到期；不会中断已启动的进程。`
    : '此设置只控制明确要求的固定检查。固定检查会直接运行本机进程。';
  const commandHint = eligible
    ? '当前项目可运行固定检查。'
    : '固定检查需要 package.json 脚本或 tsconfig.json。';

  const terminalHint = '开启「完全访问」后，当前已授权项目内的文件可自动读写，项目命令在系统沙箱中自动执行。其他目录授权不变。';
  const filesystemLabel = filesystem.working ? filesystem.progress
    : filesystem.loading ? '检查文件工具…'
      : filesystem.ready ? '文件已就绪'
        : filesystem.status?.state === 'unavailable' ? '文件不可用'
          : '启用文件工具';
  const filesystemHint = filesystem.ready
    ? projectWriteEnabled ? '本地文件工具已就绪，可在当前项目读写；其他目录权限不变。' : '本地文件工具已启动且只读。本轮新生成的交付文件仍会自动存入当前项目，不覆盖已有文件。'
    : filesystem.status?.state === 'unavailable'
      ? '当前本机环境无法启动 Filesystem；新生成的交付文件仍可自动存入项目。'
      : fullAccessWrite ? '完全访问已允许本轮在当前已授权项目内读写；Filesystem 工具可选启用，生成的交付文件仍自动存入项目且不覆盖。'
      : '首次启用会下载并安装官方 Filesystem 服务；本地文件工具默认只读。选中项目后，本轮新生成的交付文件会自动存入项目且不覆盖；修改现有文件仍需单独授权。';

  async function apply(action: () => Promise<void>) {
    if (busy || working) return;
    setNotice('');
    setWorking(true);
    try {
      await action();
      setWorktreeManagerOpen(false);
      if (panelRef.current) panelRef.current.open = false;
      if (worktreePanelRef.current) worktreePanelRef.current.open = false;
    }
    catch (error) {
      setNotice(error instanceof Error ? error.message : '项目操作失败，请重试。');
      if (panelRef.current) panelRef.current.open = true;
    }
    finally { setWorking(false); }
  }

  const options: SelectMenuOption<string>[] = [
    { value: noProject, label: '不在项目中工作', icon: folderIcon, description: '不绑定工作目录' },
    ...projects.map((path) => ({ value: path, label: folderName(path), icon: folderIcon, description: path, deletable: true, deleteLabel: `从项目列表移除${folderName(path)}` })),
    ...(missing && directory ? [{ value: directory, label: `${folderName(directory)}（目录失效）`, description: directory, icon: folderIcon, disabled: true }] : []),
    ...(available ? [{ value: pickFolder, label: '选择本机文件夹…', icon: folderIcon, description: '只读加入项目；不自动授权命令或写入。' }]
      : access ? [{ value: refreshProjects, label: '请在主机本机或登录后的局域网模式选择项目', disabled: true }]
      : [{ value: refreshProjects, label: '重新读取项目列表' }]),
  ];
  if (directory && !available) options.push({ value: directory, label: `${folderName(directory)}（未连接）`, icon: folderIcon, disabled: true });

  const projectLabel = directory
    ? `${folderName(directory)}${missing ? '（目录失效）' : !available ? '（未连接）' : ''}`
    : '选择项目';

  return (<>
    <details ref={panelRef} className={`composer-project-context${directory ? ' has-project' : ''}`} onKeyDown={(event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (panelRef.current) {
        panelRef.current.open = false;
        panelRef.current.querySelector('summary')?.focus();
      }
    }}>
      <summary className="agent-project-context-trigger" aria-label={`工作项目：${projectLabel}；固定检查权限：${activeGrant ? '本地自动' : '每次确认'}`}>
        {folderIcon}
        <span className="agent-project-context-name">{directory ? folderName(directory) : '项目'}</span>
        {directory && <small className={activeGrant ? 'is-automatic' : ''}>{activeGrant ? '自动' : '确认'}</small>}
        <svg className="agent-project-context-caret" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>
      </summary>
      <div className="agent-project-context-panel" role="group" aria-label="项目、命令与文件工具">
        <SelectMenu className="agent-project-select" menuClassName="agent-project-menu" menuWidth={350}
          value={directory ?? noProject} options={options} disabled={busy || working}
          triggerLabel={<span>切换项目</span>}
          ariaLabel={directory ? `当前项目：${directory}，切换项目` : '选择工作项目'}
          onDelete={(path) => {
            if (busy || working || typeof window === 'undefined') return;
            if (!window.confirm(`从 SANMAO.AI 项目列表移除“${folderName(path)}”？\n\n只会撤销对该目录的访问授权，不会删除本机文件夹或其中内容。正在使用该目录的任务后续将无法继续访问它。`)) return;
            void apply(async () => {
              await removeProjectDirectory(path);
              if (directory === path) await onSelectDirectory(null);
            });
          }}
          onChange={(value) => void apply(async () => {
            if (value === refreshProjects) { await refresh(); return; }
            if (value === pickFolder) {
              const picked = await pickProjectDirectory();
              if (picked) await onSelectDirectory(picked);
            } else await onSelectDirectory(value || null);
          })} />
        <button type="button" className="agent-project-access-trigger"
          aria-label={`固定检查权限：${directory ? activeGrant ? '本地自动' : '每次确认' : '未选择项目'}`}
          aria-pressed={Boolean(activeGrant)} aria-description={`${permissionHint} ${commandHint} ${terminalHint}`}
          disabled={busy || working || !projectAvailable} onClick={() => void apply(async () => {
            if (!projectAvailable || !directory) return;
            await changeProjectAccess(activeGrant ? null : directory);
          })}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M12 22s7-3.5 7-10V5l-7-3-7 3v7c0 6.5 7 10 7 10Z" /></svg>
          <span>{directory ? activeGrant ? '固定检查：自动' : '固定检查：确认' : '固定检查权限'}</span>
        </button>
        <button type="button" className={`agent-project-write-trigger${projectWriteEnabled ? ' is-enabled' : ''}`}
          aria-label={`项目文件工具写入：${fullAccessWrite ? '完全访问可写' : projectWriteEnabled ? '已开启' : '仅只读'}`}
          aria-pressed={projectWriteEnabled}
          aria-description={fullAccessWrite
            ? '完全访问允许本轮在当前已授权项目内自动读写；其他项目和目录权限不变。'
            : '此开关控制本地文件工具是否可改动项目文件。选中项目后，本轮新生成的交付文件会自动保存为新文件且不覆盖；命令执行权限独立管理。'}
          disabled={busy || working || !projectAvailable || fullAccessWrite}
          onClick={() => void apply(async () => {
            if (!directory || !projectAvailable || fullAccessWrite) return;
            await setProjectWriteAccess(directory, !projectWriteEnabled);
          })}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M4 4h16v16H4z"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>
          <span>{fullAccessWrite ? '本轮自动可写' : projectWriteEnabled ? '工具可写' : '工具只读'}</span>
        </button>
        {projectAvailable && <button type="button" className={`agent-project-filesystem-trigger${filesystem.ready ? ' is-ready' : ''}`}
          aria-label={`本地文件工具：${filesystemLabel}`} aria-description={filesystemHint}
          disabled={busy || working || filesystem.working || filesystem.loading || filesystem.ready || filesystem.status?.state === 'unavailable'}
          onClick={() => void apply(async () => {
            await filesystem.enable();
          })}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M3 19V5h6l2 3h10v11Z" /><path d="m9 13 2 2 4-4" /></svg>
          <span>{filesystemLabel}</span>
        </button>}
        {projectAvailable && <small className="agent-project-hint">{terminalHint}</small>}
        {notice && <small className="agent-project-notice" role="status">{notice}</small>}
      </div>
    </details>
    {projectAvailable && <details ref={worktreePanelRef} className="composer-worktree-context" onToggle={(event) => { if (!event.currentTarget.open) setWorktreeManagerOpen(false); }} onKeyDown={(event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setWorktreeManagerOpen(false);
      if (worktreePanelRef.current) {
        worktreePanelRef.current.open = false;
        worktreePanelRef.current.querySelector('summary')?.focus();
      }
    }}>
      <summary className="agent-project-worktree-context-trigger" aria-label={`隔离 worktree：${folderName(directory!)}`}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M6 3v18M6 5h11l-2 4 2 4H6"/><path d="M19 14v6m-3-3h6"/></svg>
        <span>隔离区</span>
        <svg className="agent-project-context-caret" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>
      </summary>
      <div className="agent-project-worktree-context-panel" role="group" aria-label="隔离 worktree 操作">
        <button type="button" className="agent-project-worktree-trigger"
          aria-label="为本轮任务加入隔离 worktree 指引"
          aria-description={projectWriteEnabled
            ? '加入本轮输入；发送后由 AgentRun 按当前审批策略创建、检查并应用隔离 worktree。'
            : '先为当前项目开启写入权限'}
          disabled={busy || working || !projectWriteEnabled || !onPrepareIsolatedWorktree}
          onClick={() => {
            setWorktreeManagerOpen(false);
            if (worktreePanelRef.current) worktreePanelRef.current.open = false;
            onPrepareIsolatedWorktree?.();
          }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M6 3v18M6 5h11l-2 4 2 4H6"/><path d="M19 14v6m-3-3h6"/></svg>
          <span>本轮使用隔离 worktree</span><small>加入任务</small>
        </button>
        <button type="button" className="agent-project-worktree-manager-trigger"
          aria-expanded={worktreeManagerOpen}
          aria-controls="agent-project-worktree-manager"
          disabled={busy || working}
          onClick={() => setWorktreeManagerOpen((current) => !current)}>
          <span>{worktreeManagerOpen ? '收起隔离 worktree' : '管理隔离 worktree'}</span>
        </button>
        <AgentProjectWorktreeManager
          directory={directory!}
          open={worktreeManagerOpen}
          canRequestActions={projectWriteEnabled && Boolean(onPrepareWorktreeAction)}
          onPrepareAction={(action, worktreeKey) => {
            setWorktreeManagerOpen(false);
            if (panelRef.current) panelRef.current.open = false;
            if (worktreePanelRef.current) worktreePanelRef.current.open = false;
            onPrepareWorktreeAction?.(action, worktreeKey);
          }} />
      </div>
    </details>}
  </>);
}
