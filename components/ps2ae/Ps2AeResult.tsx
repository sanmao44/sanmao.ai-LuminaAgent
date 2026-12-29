'use client';

import { useState } from 'react';
import { downloadChatBlob } from '@/lib/agent/chat-file-download';
import WorkspaceIcon from '@/components/WorkspaceIcon';
import { PS2AE, PS2AE_ASSETS, type Ps2AeReply } from '@/packages/contracts/ps2ae';
import Ps2AeImport, { type ImportHistory } from './Ps2AeImport';
import styles from './files.module.css';

const labels = { optimized: '整理完成', cleanup: '仅安全清理', backup: '保底副本，未优化' };

// Export only human-readable delivery information, never a raw receipt or reveal ticket.
export function deliveryList(reply: Ps2AeReply) {
  return [
    `${PS2AE.name} · ${reply.message}`,
    ...(reply.outputs || []).map((item, index) => item.status === 'failed'
      ? `${index + 1}. 未完成：${item.detail}${item.path ? `\n${item.path}` : ''}`
      : `${index + 1}. ${labels[item.status]}\n${item.path}\n${item.detail}`),
    'AE 导入：合成 - 保持图层大小。请核对颜色、混合模式和文字位置。',
    `可选导航：选中总合成，通过「文件 → 脚本 → 运行脚本文件」选择 ${PS2AE_ASSETS.navigator}。`,
  ].join('\n\n').replace(/\r?\n/g, '\r\n');
}

export default function Ps2AeResult({ reply, dismiss, inline = false, original, taskId, history }: {
  reply: Ps2AeReply; dismiss?: () => void; inline?: boolean; original?: string; taskId?: string; history?: ImportHistory;
}) {
  const [notice, setNotice] = useState('');
  const [opening, setOpening] = useState(false);
  const saved = reply.outputs?.some(row => row.status !== 'failed');
  const editable = inline && reply.outputs?.some(row => row.status === 'optimized' || row.status === 'cleanup');
  const manual = reply.status === 'unavailable' || reply.status === 'starting' || reply.status === 'blocked';
  async function reveal(ticket: string) {
    if (opening) return;
    setOpening(true);
    setNotice('');
    try {
      const response = await fetch(PS2AE.api, { method: 'POST', mode: 'same-origin', redirect: 'error', cache: 'no-store',
        headers: { 'X-Sanmao-PS2AE': 'reveal', 'X-Sanmao-PS2AE-Result': ticket } });
      const result: Ps2AeReply = await response.json();
      if (!response.ok || result.status !== 'revealed') setNotice(result.message || '未能定位文件，请复制路径查找。');
    } catch { setNotice('无法连接本机，请复制路径查找。'); }
    finally { setOpening(false); }
  }
  async function copy(file: string) {
    try { await navigator.clipboard.writeText(file); setNotice('已复制成品路径。'); }
    catch { setNotice('无法访问剪贴板，请手动选中并复制路径。'); }
  }
  function saveList() {
    const blob = new Blob(['\uFEFF', deliveryList(reply)], { type: 'text/plain;charset=utf-8' });
    downloadChatBlob(blob, 'ps图层整理-处理清单.txt');
  }
  return (
    <section className={`${styles.result} ${inline ? styles.inlineResult : ''}`} aria-label="ps图层整理结果">
      <div className={styles.row}>
        <strong role="status">{reply.message}</strong>
        <div className={styles.tools}>
          {saved && <button type="button" title="下载含本机路径和处理报告的 TXT 文件" onClick={saveList}>保存清单</button>}
          {dismiss && <button type="button" onClick={dismiss} aria-label={editable ? '返回分层' : '关闭整理结果'}>
            {editable ? '返回分层' : '关闭'}</button>}
        </div>
      </div>
      {reply.outputs?.map((item, index) => item.status === 'failed'
        ? <div className={styles.failure} key={index}>
          <div>{item.detail}</div>
          {item.path && <div className={styles.row}>
            <bdi dir="ltr">{item.path}</bdi>
            <button type="button" onClick={() => copy(item.path!)}>复制路径</button>
          </div>}
        </div>
        : <div className={styles.output} key={item.ticket || index}>
          <div className={styles.fileHeading}>
            <strong><bdi>{item.path.split(/[\\/]/).pop()}</bdi></strong>
            {item.status !== 'optimized' && <strong>{labels[item.status]}</strong>}
          </div>
          {item.ticket && item.status !== 'backup' && <Ps2AeImport ticket={item.ticket} original={original} history={history} />}
          <div className={styles.row}>
            {item.ticket ? <button type="button" disabled={opening} className={styles.path} onClick={() => reveal(item.ticket!)} title="在资源管理器中定位成品" aria-label={`定位文件 ${item.path}`}>
              <WorkspaceIcon name="folder" size={16} /><span>定位文件</span><bdi dir="ltr">{item.path}</bdi>
            </button> : <span className={styles.path}>
              <WorkspaceIcon name="folder" size={16} /><span>已保存</span><bdi dir="ltr">{item.path}</bdi>
            </span>}
            {item.ticket && <a className={styles.download} href={`${PS2AE.download}?ticket=${encodeURIComponent(item.ticket)}`}
              download={item.path.split(/[\\/]/).pop() || 'Photoshop-output.psd'} title="下载整理后的 PSD">
              <WorkspaceIcon name="download" size={15} />下载 PSD
            </a>}
            <button type="button" onClick={() => copy(item.path)}>复制路径</button>
          </div>
          {item.detail && <details><summary>查看处理报告</summary><div>{item.detail}</div></details>}
        </div>)}
      {notice && <div role="status">{notice}</div>}
      <div className={styles.row}>
        {saved ? <a href={`${PS2AE.api}?asset=navigator`} download={PS2AE_ASSETS.navigator}>
          <WorkspaceIcon name="download" size={15} />下载 AE 图层导航脚本
        </a> : reply.status === 'cancelled' && taskId ? <a href={PS2AE.page} data-ps2ae-resume={taskId}>返回选稿</a>
          : manual ? <a href={`${PS2AE.api}?asset=photoshop`} download={PS2AE_ASSETS.photoshop}>下载 Photoshop 脚本</a>
          : <a data-ps2ae-workbench href={PS2AE.page}>在 Photoshop 中选稿或下载脚本</a>}
        {manual && <span>在 Photoshop 的「文件 → 脚本 → 浏览」中运行并重新选稿</span>}
        {saved && !reply.outputs?.some(row => row.status !== 'failed' && row.status !== 'backup' && row.ticket) &&
          <span>手动导入选「合成 - 保持图层大小」</span>}
      </div>
    </section>
  );
}
