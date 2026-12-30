import WorkspaceIcon from '@/components/WorkspaceIcon';
import { PS2AE } from '@/packages/contracts/ps2ae';

function FigmaAeMenuItem() {
  return <a className="agent-composer-add-action" role="menuitem" data-agent-settings-dismiss="true" href="/figma-psd" title="生成 AE 可动画的分层 PSD 和导入脚本">
    <WorkspaceIcon name="image" size={15}/><span>Figma → AE 动画分层</span><small>SVG 或设计链接</small>
  </a>;
}

export default function Ps2AeMenuItem({ count=0, onOpen }: { count?:number; onOpen?:()=>void }) {
  const hint=count ? '已附 '+count+' 份' : 'PSD → AE';
  if(onOpen) return <>
    <button type="button" role="menuitem" onClick={onOpen}>
      <span aria-hidden="true"><WorkspaceIcon name="folder" size={16}/></span><span><strong>{PS2AE.name}</strong><small>{hint} · 本机处理</small></span>
    </button>
    <FigmaAeMenuItem/>
  </>;
  return <>
    <a className="agent-composer-add-action" data-agent-settings-dismiss="true" href={PS2AE.page} title="用本机 Photoshop 整理分层副本，供 AE 导入">
      <WorkspaceIcon name="image" size={15}/><span>{PS2AE.name}</span><small>{hint}</small>
    </a>
    <FigmaAeMenuItem/>
  </>;
}
