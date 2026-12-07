import { useId, useRef, useState } from 'react';
import type { AgentProjectAccessState } from '@/packages/contracts/project-command';

export default function AgentProjectAccessControl({ access, busy, refresh, changeProjectAccess }: {
  access: AgentProjectAccessState | null;
  busy: boolean;
  refresh: () => Promise<void>;
  changeProjectAccess: (directory: string | null) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const explainId = useId();
  const [chosenProject, setChosenProject] = useState('');
  const [error, setError] = useState('');
  const active = access?.grant && access.grant.expiresAt > Date.now() ? access.grant : null;
  const projects = access?.projects ?? [];
  const directory = projects.includes(chosenProject) ? chosenProject : active?.directory || projects[0] || '';

  async function apply(target: string | null) {
    setError('');
    try { await changeProjectAccess(target); dialog.current?.close(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : '未能确认权限变更。'); }
  }

  return (
    <div className="composer-project-access">
      <button type="button" className="agent-project-access-trigger" aria-haspopup="dialog" aria-label="命令权限"
        data-granted={Boolean(active)} title={active?.directory} onClick={() => {
          setChosenProject(''); setError(''); dialog.current?.showModal(); void refresh();
        }}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M12 22s7-3.5 7-10V5l-7-3-7 3v7c0 6.5 7 10 7 10Z" /></svg>
        <span>{active ? '项目自动执行' : '每次确认'}</span>
      </button>
      <dialog ref={dialog} className="agent-project-access-dialog" aria-labelledby={titleId} aria-describedby={explainId}>
        <h2 id={titleId}>命令权限</h2>
        <p id={explainId}>默认每次确认。可为一个已授权项目临时开启自动执行，授权在本浏览器的所有对话中生效。</p>
        {active && <p className="agent-project-grant-info">当前：<strong>{active.directory}</strong><br />{new Date(active.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} 到期。撤销不会中断已启动的进程。</p>}
        {!access ? <p>尚未读取本机授权状态。关闭后重新打开可重试。</p>
          : !access.available ? <p>自动执行仅在本机桌面启动模式可用，当前仍需逐次确认。</p>
          : !projects.length ? <p>请先在「本地文件」工具的授权范围添加可信项目目录。</p>
          : <label>可信项目<select aria-label="可信项目" value={directory} disabled={busy} onChange={(event) => setChosenProject(event.currentTarget.value)}>
            {projects.map((project) => <option key={project} value={project}>{project}</option>)}
          </select></label>}
        <p>只自动执行明确要求的 test、lint、build、check、typecheck。项目脚本按当前系统账户运行，只授权你信任且已审阅的代码；不是沙箱，不开放任意 Shell 或 MCP 写入。</p>
        {error && <p role="alert">{error}</p>}
        <div className="agent-project-access-actions">
          <button type="button" disabled={busy} onClick={() => dialog.current?.close()}>关闭</button>
          {active && <button type="button" disabled={busy} onClick={() => { void apply(null); }}>恢复每次确认</button>}
          {access?.available && directory && <button type="button" disabled={busy || directory === active?.directory} onClick={() => { void apply(directory); }}>授权 30 分钟</button>}
        </div>
      </dialog>
    </div>
  );
}
