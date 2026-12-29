'use client';

import { useEffect, useRef, useState } from 'react';
import WorkspaceIcon from '@/components/WorkspaceIcon';
import SelectMenu from '@/components/SelectMenu';
import controls from './controls.module.css';
import { isLocalDesignHost } from '@/lib/ps2ae/client';
import { PS2AE, PS2AE_ASSETS, PS2AE_DISPATCHED_HEADER, PS2AE_FPS, PS2AE_IMPORT, type Ps2AeImportSettings, type Ps2AeReply } from '@/packages/contracts/ps2ae';
import styles from './import.module.css';

function FirstFrame({ image, original }: { image: string; original?: string }) {
  const [mode, setMode] = useState<'ae' | 'source' | 'diff'>('ae');
  return <div className={styles.frame}>
    <div className={styles.choices} role="group" aria-label="AE 首帧对照">
      <button type="button" aria-pressed={mode === 'ae'} onClick={() => setMode('ae')}>AE 首帧</button>
      {original && <>
        <button type="button" aria-pressed={mode === 'source'} onClick={() => setMode('source')}>PS 原稿</button>
        <button type="button" aria-pressed={mode === 'diff'} onClick={() => setMode('diff')}>差值</button>
      </>}
    </div>
    <div className={styles.images}>
      <img src={mode === 'source' ? original : image} alt={mode === 'source' ? 'Photoshop 原稿' : '新合成的 AE 首帧'} />
      {original && mode === 'diff' && <img src={original} alt="与 PS 原稿的画面差值" />}
    </div>
    <small>缩略图仅供目视核对。请在 AE 中检查颜色、剪贴关系和文字位置。</small>
  </div>;
}

const switches = [
  ['anchors', '组合与路径锚点居中'], ['labels', '按类型和名称标色'], ['navigator', '打开图层导航'],
  ['typeCopies', '生成隐藏的 AE 文字副本'], ['capture', '回传首帧'],
] as const;

// A workspace can revisit its last output. Keep the last attempt with that delivery only.
export type ImportHistory = Map<string, { settings: Ps2AeImportSettings; reply: Ps2AeReply }>;
const unconfirmed = { status: 'sent', message: '无法确认导入结果，请先查看 AE 项目面板，避免重复发送。' } as const;

export default function Ps2AeImport({ ticket, original, history }: { ticket: string; original?: string; history?: ImportHistory }) {
  const [settings, setSettings] = useState<Ps2AeImportSettings>(() => history?.get(ticket)?.settings ?? PS2AE_IMPORT);
  const [phase, setPhase] = useState<'idle' | 'preparing' | 'dispatched'>('idle');
  const [reply, setReply] = useState<Ps2AeReply | undefined>(() => history?.get(ticket)?.reply);
  const [previous, setPrevious] = useState<Ps2AeImportSettings>();
  const pending = phase !== 'idle';
  const [expanded, setExpanded] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const valid = settings.duration >= 1 && settings.duration <= 3600 && Number.isInteger(settings.duration);
  const requested = !previous && (reply?.status === 'sent' || reply?.status === 'imported');
  async function send() {
    if (active.current || !valid || requested) return;
    if (!isLocalDesignHost(window.location.hostname)) {
      setReply({ status: 'blocked', message: '请从本机工作区导入，或使用 AE 导入脚本。' });
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setPhase('preparing');
    setPrevious(undefined);
    history?.set(ticket, { settings, reply: unconfirmed });
    setExpanded(false);
    setReply(undefined);
    try {
      const response = await fetch(PS2AE.api, {
        method: 'POST', mode: 'same-origin', redirect: 'error', cache: 'no-store', signal: controller.signal,
        headers: { 'X-Sanmao-PS2AE': 'send', 'X-Sanmao-PS2AE-Result': ticket,
          'X-Sanmao-PS2AE-Import': JSON.stringify(settings) },
      });
      if (!controller.signal.aborted && response.headers.get(PS2AE_DISPATCHED_HEADER) === '1') setPhase('dispatched');
      const result: Ps2AeReply = await response.json();
      if (!controller.signal.aborted) {
        history?.set(ticket, { settings, reply: result });
        setReply(result);
      }
    } catch {
      if (!controller.signal.aborted) setReply(unconfirmed);
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setPhase('idle');
    }
  }
  return <div className={styles.panel}>
    <div className={styles.actions}>
      {pending || requested ? <>
        <strong className={styles.progress} data-confirmed={reply?.status === 'imported'} role="status">
          {reply?.status === 'imported' && <WorkspaceIcon name="check" size={15} />}
          {phase === 'preparing' ? '正在准备导入…' : phase === 'dispatched' ? '已发往 AE' :
            reply?.status === 'imported' ? 'AE 已导入' : '导入结果待确认'}
        </strong>
        <span>{settings.fps} fps · {settings.duration} 秒</span>
        {requested && <button type="button" onClick={() => setPrevious(settings)}>再次导入…</button>}
      </> : <>
        <button type="button" className={styles.send} disabled={!valid} onClick={() => void send()}>
          <WorkspaceIcon name="upRight" size={15}/>{previous ? '确认再次导入' : '发送到 AE'}
        </button>
        {previous && <button type="button" onClick={() => {
          setSettings(previous); setPrevious(undefined); setExpanded(false);
        }}>取消</button>}
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <WorkspaceIcon name="settings" size={14}/>{settings.fps} fps · {valid ? settings.duration + ' 秒' : '检查时长'}
        </button>
        <span>合成 · 保持图层大小</span>
      </>}
    </div>
    {expanded && <fieldset disabled={pending || requested} className={styles.options}>
      <div className={styles.rate}>帧率
        <SelectMenu ariaLabel="合成帧率" value={settings.fps} onChange={fps => setSettings({ ...settings, fps })}
          options={PS2AE_FPS.map(value => ({ value, label: String(value) }))} disabled={pending || requested}
          className={controls.select} menuClassName={controls.menu} menuWidth={112} />
      </div>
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
    {previous && <span role="status">再次导入会新建一份合成。请先确认 AE 项目面板里是否已有成品。</span>}
    {phase === 'dispatched' && <span role="status">现在可以切到 AE 查看合成，网页会继续等待回执。</span>}
    {reply && !previous && <div role="status">{reply.message} {!requested &&
      <a href={PS2AE.api + '?asset=importer'} download={PS2AE_ASSETS.importer}>下载 AE 导入脚本</a>}</div>}
    {reply?.aeFrame && !previous && <details><summary>{original ? '对比 PS 原稿和 AE 首帧' : '查看 AE 首帧'}</summary>
      <FirstFrame image={reply.aeFrame} original={original} /></details>}
  </div>;
}
