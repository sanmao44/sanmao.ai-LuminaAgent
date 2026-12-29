'use client';

import { useEffect, useRef, useState } from 'react';
import WorkspaceIcon from '@/components/WorkspaceIcon';
import { isLocalDesignHost } from '@/lib/ps2ae/client';
import { PS2AE, PS2AE_ASSETS, PS2AE_FPS, PS2AE_IMPORT, type Ps2AeImportSettings, type Ps2AeReply } from '@/packages/contracts/ps2ae';
import styles from './import.module.css';

function FirstFrame({ image, original }: { image: string; original?: string }) {
  const [mode, setMode] = useState<'ae' | 'source' | 'diff'>('ae');
  return <div className={styles.frame}>
    <div className={styles.choices} role="group" aria-label="AE 首帧对照">
      <button type="button" aria-pressed={mode === 'ae'} onClick={() => setMode('ae')}>AE 首帧</button>
      {original && <>
        <button type="button" aria-pressed={mode === 'source'} onClick={() => setMode('source')}>预检原稿</button>
        <button type="button" aria-pressed={mode === 'diff'} onClick={() => setMode('diff')}>差值</button>
      </>}
    </div>
    <div className={styles.images}>
      <img src={mode === 'source' ? original : image} alt={mode === 'source' ? '预检时的 Photoshop 原稿' : '新合成的 AE 首帧'} />
      {original && mode === 'diff' && <img src={original} alt="与预检原稿的画面差值" />}
    </div>
    <small>缩略图仅供目视核对。请在 AE 中检查颜色、剪贴关系和文字位置。</small>
  </div>;
}

const switches = [
  ['anchors', '组合与路径锚点居中'], ['labels', '按类型和名称标色'], ['navigator', '打开图层导航'],
  ['typeCopies', '生成隐藏的 AE 文字副本'], ['capture', '回传首帧'],
] as const;

export default function Ps2AeImport({ ticket, original }: { ticket: string; original?: string }) {
  const [settings, setSettings] = useState<Ps2AeImportSettings>(PS2AE_IMPORT);
  const [pending, setPending] = useState(false);
  const [reply, setReply] = useState<Ps2AeReply>();
  const [expanded, setExpanded] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const valid = settings.duration >= 1 && settings.duration <= 3600 && Number.isInteger(settings.duration);
  const requested = reply?.status === 'sent' || reply?.status === 'imported';
  async function send() {
    if (active.current || !valid || requested) return;
    if (!isLocalDesignHost(window.location.hostname)) {
      setReply({ status: 'blocked', message: '请从本机工作区导入，或使用 AE 导入脚本。' });
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setReply(undefined);
    try {
      const response = await fetch(PS2AE.api, {
        method: 'POST', mode: 'same-origin', redirect: 'error', cache: 'no-store', signal: controller.signal,
        headers: { 'X-Sanmao-PS2AE': 'send', 'X-Sanmao-PS2AE-Result': ticket,
          'X-Sanmao-PS2AE-Import': JSON.stringify(settings) },
      });
      const result: Ps2AeReply = await response.json();
      if (!controller.signal.aborted) setReply(result);
    } catch {
      if (!controller.signal.aborted) setReply({ status: 'sent', message: '连接中断，无法确认导入。请先在 AE 项目面板检查。' });
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }
  return <div className={styles.panel}>
    <div className={styles.actions}>
      {requested ? <button type="button" onClick={() => setReply(undefined)}>准备再次导入</button>
        : <button type="button" className={styles.send} disabled={pending || !valid} onClick={() => void send()}>
          <WorkspaceIcon name="upRight" size={15}/>{pending ? '等待 AE 回执…' : '发送到 AE'}
        </button>}
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <WorkspaceIcon name="settings" size={14}/>{settings.fps} fps · {valid ? settings.duration + ' 秒' : '检查时长'}
      </button>
      <span>合成 · 保持图层大小</span>
    </div>
    {expanded && <fieldset disabled={pending || requested} className={styles.options}>
      <label>帧率 <select value={settings.fps} onChange={e => setSettings({ ...settings, fps: Number(e.target.value) })}>
        {PS2AE_FPS.map(rate => <option key={rate}>{rate}</option>)}
      </select></label>
      <label>时长 <input type="number" min={1} max={3600} step={1} value={settings.duration || ''} aria-invalid={!valid}
        onFocus={e => e.target.select()}
        onChange={e => setSettings({ ...settings, duration: Number(e.target.value) })} /> 秒</label>
      {switches.map(([key, name]) => <label key={key}>
        <input type="checkbox" checked={settings[key]} onChange={e => setSettings({ ...settings, [key]: e.target.checked })}/>{name}
      </label>)}
      {!valid && <span role="alert">请输入 1 到 3600 的整数秒数。</span>}
      <small>只设置新合成。回传结果需要 AE 允许脚本写入文件。{settings.navigator && '导航优先显示静态 PSD 参考图，可切换线框，在「动效工具」里改锚点、建总控或生成描边。'}</small>
      {settings.typeCopies && <small>按 PSD 记录最多尝试转换 64 个名称唯一的文字层。原稿保持显示，在导航筛选「AE 文字」找副本。重名或不兼容的层请单独处理。</small>}
    </fieldset>}
    {pending && <span role="status">可以切到 AE 查看合成。若 AE 未允许脚本写入文件，此处收不到回执，请勿重复发送。</span>}
    {reply && <div role="status">{reply.message} {reply.status !== 'imported' &&
      <a href={PS2AE.api + '?asset=importer'} download={PS2AE_ASSETS.importer}>下载 AE 导入脚本</a>}</div>}
    {reply?.aeFrame && <FirstFrame image={reply.aeFrame} original={original} />}
  </div>;
}
