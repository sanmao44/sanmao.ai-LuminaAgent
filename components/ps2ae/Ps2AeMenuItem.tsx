import WorkspaceIcon from '@/components/WorkspaceIcon';
import { PS2AE } from '@/packages/contracts/ps2ae';

export default function Ps2AeMenuItem({ count = 0, onOpen }: { count?: number; onOpen?: () => void }) {
  const hint = count ? `已附 ${count} 份` : 'PSD → AE';
  if (onOpen) return (
    <button type="button" role="menuitem" onClick={onOpen}>
      <span aria-hidden="true"><WorkspaceIcon name="folder" size={16} /></span>
      <span><strong>{PS2AE.name}</strong><small>{hint} · 本机处理</small></span>
    </button>
  );
  return (
    <a className="agent-composer-add-action" data-agent-settings-dismiss="true" href={PS2AE.page}
      target="_blank" rel="noreferrer" title="用本机 Photoshop 整理分层副本，供 AE 导入" style={{ textDecoration: 'none' }}>
      <WorkspaceIcon name="image" size={15} />
      <span>{PS2AE.name}</span>
      <small>{hint}</small>
    </a>
  );
}
