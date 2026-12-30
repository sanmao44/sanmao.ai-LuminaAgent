"use client";

import { type CSSProperties, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CanvasCore } from '@/packages/canvas-core/runtime';
import type { RuntimeServiceStatus } from '@/packages/contracts/runtime-service';
import { CanvasCollaborationClient } from '@/lib/canvas/collaboration-client';
import type { CanvasDocument } from '@/lib/canvas/types';
import { nodeSize } from '@/lib/canvas/model';
import { copyText } from '@/lib/client-copy-text';
import { WorkspaceReauthButton } from '../WorkspaceLogin';
import { lanEntryAddresses, lanEntries } from '../lan-share-entry';
import './CanvasCollaboration.css';

const colors = ['#6948ce', '#0b766b', '#ba4823', '#2563ba', '#ab326b', '#70600e'];
const color = (index: number) => colors[index % colors.length];

export function useCanvasCollaboration(canvasId: string, core: CanvasCore<CanvasDocument>, ready: boolean,
  paused: { current: boolean }, retry: () => void, notify: (message: string, kind: 'error') => void) {
  const canJoin = useRef(ready);
  canJoin.current = ready;
  const client = useMemo(() => new CanvasCollaborationClient(canvasId, core, value => {
    paused.current = value;
    if (!value) retry();
  }, message => notify(message, 'error'), () => canJoin.current), [canvasId, core, notify, paused, retry]);
  useEffect(() => { if (canvasId) return client.connect(); }, [client, canvasId]);
  return client;
}

export function CollaborationMenu({ client }: { client: CanvasCollaborationClient }) {
  const view = useSyncExternalStore(client.subscribe, client.snapshot, client.snapshot);
  const id = useId();
  const [feedback, setFeedback] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let saved = '';
    try { saved = localStorage.getItem('sanmao.canvas.nickname') || ''; } catch {}
    setName(saved);
    if (saved) client.rename(saved);
  }, [client]);
  if (!view.lan) return null;
  const self = view.peers.find(p => p.id === view.self);
  const invite = async () => {
    try {
      const status: RuntimeServiceStatus = await (await fetch('/api/runtime', { cache: 'no-store' })).json();
      const address = lanEntryAddresses(status.lanUrls || [], lanEntries[0], location.origin)[0]?.url;
      if (!address) return setFeedback('未找到局域网地址，请检查主机网络');
      const url = new URL(address);
      url.searchParams.set('collab', client.canvasId);
      try { await copyText(url.href, panel.current!); setFeedback('已复制本画布链接，登录后即可加入'); }
      catch { setFeedback(url.href); }
    } catch { setFeedback('无法获取邀请地址，请稍后重试'); }
  };
  return <>
    <button className="canvas-coop-trigger" type="button" popoverTarget={id} aria-label="画布协作" title="局域网画布协作">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2 20v-1a7 6 0 0 1 14 0v1M16 5a3.5 3.5 0 0 1 0 7m2 2a6 6 0 0 1 4 6"/></svg>
      {view.issue ? '重连中' : view.room ? `${view.peers.length} 人在线` : '协作'}
    </button>
    <div id={id} ref={panel} popover="auto" className="canvas-coop-panel" role="dialog" aria-label="局域网协作" onKeyDown={e => e.stopPropagation()}>
      <header><strong>画布协作</strong><button type="button" aria-label="关闭协作面板" popoverTarget={id} popoverTargetAction="hide">×</button></header>
      <p>{view.room ? '选中节点后独占编辑，取消选择或闲置 15 秒后释放。每个人的视角独立。' : view.host ? '仅对当前画布开启。已登录的局域网成员打开此画布后可共同编辑。' : '请在主机的 localhost 页面开启此画布的协作，开启后将自动加入。'}</p>
      <label>我的昵称<input value={name} placeholder={self?.name || '自动分配'} maxLength={16} onChange={e => {
        const value = e.target.value;
        setName(value); client.rename(value);
        try { localStorage.setItem('sanmao.canvas.nickname', value); } catch {}
      }} /></label>
      {view.room && <>
        <ul>{view.peers.map(p => <li key={p.id}><i style={{ background: color(p.color) }}>{p.name.slice(0, 1)}</i>
          <span>{p.name}{p.id === view.self && '（我）'}</span><small>{p.locks.length ? `占用 ${p.locks.length} 个节点` : '在线'}</small></li>)}</ul>
        <label>显示其他成员的光标<input type="checkbox" checked={!view.hidden} onChange={client.toggleCursors} /></label>
        <button type="button" className="primary" onClick={invite}>复制协作链接</button>
      </>}
      {view.host && <button type="button" className={view.room ? '' : 'primary'} disabled={busy} onClick={async () => {
        if (view.room && view.peers.length > 1 && !window.confirm('结束这张画布的实时协作？其他成员将恢复普通共享。')) return;
        setFeedback(''); setBusy(true);
        try { await client.toggle(); } finally { setBusy(false); }
      }}>{view.room ? '结束协作' : '开启实时协作'}</button>}
      {view.unauthorized && <WorkspaceReauthButton className="primary" onRetry={client.retry} />}
      {(view.issue || feedback) && <p role="status">{view.issue || feedback}</p>}
    </div>
  </>;
}

export function CollaborationOverlay({ client, document }: { client: CanvasCollaborationClient; document: CanvasDocument }) {
  const view = useSyncExternalStore(client.subscribe, client.snapshot, client.snapshot);
  const { x, y, zoom } = document.camera;
  return <>{view.peers.filter(p => p.id !== view.self).map(peer => <div className="canvas-coop-overlay" key={peer.id} aria-hidden="true" style={{ color: color(peer.color), "--peer-color": color(peer.color) } as CSSProperties}>
    {peer.locks.map(id => {
      const node = document.nodes.find(n => n.id === id);
      if (!node) return null;
      const { w, h } = nodeSize(node);
      return <div key={id} className="canvas-coop-lock" style={{ left: x + node.x * zoom, top: y + node.y * zoom, width: w * zoom, height: h * zoom }}><span>{peer.name} · 编辑中</span></div>;
    })}
    {!view.hidden && peer.cursor && <div className="canvas-coop-cursor" style={{ transform: `translate(${x + peer.cursor.x * zoom}px, ${y + peer.cursor.y * zoom}px)` }}>
      <svg width="18" height="22" viewBox="0 0 18 22"><path d="M1 1L16 15L9 15L5 20Z" fill="currentColor" stroke="white" strokeWidth="1.5" strokeLinejoin="round"/></svg><span>{peer.name}</span>
    </div>}
  </div>)}</>;
}
