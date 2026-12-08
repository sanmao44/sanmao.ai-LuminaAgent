'use client';

import { useState } from 'react';
import SelectMenu, { type SelectMenuOption } from '@/components/SelectMenu';
import type { AgentProjectAccessState, AgentProjectGrant } from '@/packages/contracts/project-command';

const pickFolder = 'pick-local-project';
const refreshProjects = 'refresh-local-projects';
const noProject = '';
const folderName = (path: string) => path.split(/[\\/]/u).filter(Boolean).at(-1) || path;

const folderIcon = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M3 19V5h6l2 3h10v11Z" /></svg>;

export default function AgentProjectAccessControl({ directory, access, busy, projectGrant, refresh, changeProjectAccess, pickProjectDirectory, onSelectDirectory }: {
  directory: string | null;
  access: AgentProjectAccessState | null;
  busy: boolean;
  projectGrant: AgentProjectGrant | null;
  refresh: () => Promise<void>;
  changeProjectAccess: (directory: string | null) => Promise<unknown>;
  pickProjectDirectory: () => Promise<string | null>;
  onSelectDirectory: (directory: string | null) => Promise<void>;
}) {
  const [notice, setNotice] = useState('');
  const [working, setWorking] = useState(false);
  const available = access?.available === true;
  const projects = access?.projects ?? [];
  const missing = Boolean(directory && available && !projects.includes(directory));
  const activeGrant = projectGrant && projectGrant.directory === directory ? projectGrant : null;
  const eligible = Boolean(directory && access?.commandProjects?.includes(directory));
  const permissionHint = activeGrant
    ? `点击恢复每次确认。授权 ${new Date(activeGrant.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} 到期；不会中断已启动的进程。`
    : '点击为当前项目开启 30 分钟自动执行，仅限明确请求的 test、lint、build、check、typecheck。项目脚本以本机账户运行；不在沙箱内，不会开启 MCP 写入。';

  async function apply(action: () => Promise<void>) {
    if (busy || working) return;
    setNotice('');
    setWorking(true);
    try { await action(); }
    catch (error) { setNotice(error instanceof Error ? error.message : '项目操作失败，请重试。'); }
    finally { setWorking(false); }
  }

  const options: SelectMenuOption<string>[] = [
    { value: noProject, label: '不在项目中工作', icon: folderIcon, description: '不绑定工作目录' },
    ...projects.map((path) => ({ value: path, label: <span title={path}>{folderName(path)}</span>, icon: folderIcon, description: path })),
    ...(missing && directory ? [{ value: directory, label: `${folderName(directory)}（目录失效）`, description: directory, icon: folderIcon, disabled: true }] : []),
    ...(available ? [{ value: pickFolder, label: '选择本机文件夹…', icon: folderIcon, description: '只读加入项目；不自动授权命令或写入。' }]
      : access ? [{ value: refreshProjects, label: '本机启动模式下可选择项目', disabled: true }]
      : [{ value: refreshProjects, label: '重新读取项目列表' }]),
  ];
  if (directory && !available) options.push({ value: directory, label: `${folderName(directory)}（未连接）`, icon: folderIcon, disabled: true });

  return (
    <div className="composer-project-context" role="group" aria-label="工作目录与命令权限">
      <SelectMenu className="agent-project-select" menuClassName="agent-project-menu" menuWidth={350}
        value={directory ?? noProject} options={options} disabled={busy || working}
        triggerLabel={directory ? <span title={directory}>{folderName(directory)}{missing ? '（目录失效）' : !available ? '（未连接）' : ''}</span> : '选择项目'}
        ariaLabel={directory ? `当前项目：${folderName(directory)}，切换项目` : '选择工作项目'}
        onChange={(value) => void apply(async () => {
          if (value === refreshProjects) { await refresh(); return; }
          if (value === pickFolder) {
            const picked = await pickProjectDirectory();
            if (picked) await onSelectDirectory(picked);
          } else await onSelectDirectory(value || null);
        })} />
      <button type="button" className="agent-project-access-trigger" aria-label={`命令权限：${activeGrant ? '项目自动执行' : '每次确认'}`}
        aria-pressed={Boolean(activeGrant)} title={eligible || activeGrant ? permissionHint : '请先选择支持固定检查的本机项目'}
        disabled={busy || working} onClick={() => void apply(async () => {
          if (!eligible && !activeGrant) {
            const hint = !access ? '正在重新读取项目授权。请先选择工作项目。'
              : !available ? '命令自动执行只在本机启动模式可用。'
              : !directory ? '点左侧「选择项目」，选择要运行检查的文件夹。'
              : '此目录暂不支持固定项目检查。请选择有 package.json 或 tsconfig.json 的项目。';
            setNotice(hint);
            if (!access) await refresh();
            return;
          }
          await changeProjectAccess(activeGrant ? null : directory);
          setNotice(activeGrant ? '已恢复每次确认。' : '已为当前项目开启 30 分钟自动执行，仅限固定检查。');
        })}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M12 22s7-3.5 7-10V5l-7-3-7 3v7c0 6.5 7 10 7 10Z" /></svg>
        <span>{activeGrant ? '项目自动执行' : '每次确认'}</span>
      </button>
      {notice && <small className="agent-project-notice" role="status">{notice}</small>}
    </div>
  );
}
