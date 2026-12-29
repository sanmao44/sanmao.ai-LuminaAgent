'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react';
import WorkspaceIcon from '@/components/WorkspaceIcon';
import { PS2AE, PS2AE_ASSETS, type Ps2AeConversationTask, type Ps2AeReply } from '@/packages/contracts/ps2ae';
import { PHOTOSHOP_ACCEPT, isPhotoshopFile } from '@/packages/contracts/photoshop';
import { isPs2AeInvocation } from '@/packages/agent-core/ps2ae-request';
import type { ChatFile } from '@/lib/client-history';
import { formatFileSize } from '@/lib/chat-file-preview';
import { skillTriggerText } from '@/lib/skill-picker';
import { createDesignSources, designBatchProblem, isLocalDesignHost, sendDesigns, splitDesignFiles } from '@/lib/ps2ae/client';
import Ps2AeResult from './Ps2AeResult';
import { PS2AE_PRESETS, type Ps2AeSettings } from '@/packages/contracts/ps2ae-motion';
import Ps2AeSettingsPanel from './Ps2AeSettings';
import styles from './files.module.css';

// Only an explicitly opened dialog or the tool page may probe the desktop.
export function usePs2AeAvailability() {
  const [local, setLocal] = useState<boolean | null>(null);
  const [canConfigure, setCanConfigure] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [configureNotice, setConfigureNotice] = useState('');
  useEffect(() => {
    const localBrowser = isLocalDesignHost(window.location.hostname);
    setCanConfigure(localBrowser);
    if (!localBrowser) { setLocal(false); return; }
    const check = new AbortController();
    const timer = setTimeout(() => { check.abort(); setLocal(false); }, 8000);
    void fetch(PS2AE.api, { cache: 'no-store', mode: 'same-origin', redirect: 'error', signal: check.signal })
      .then(async response => response.ok && (await response.json()).canLaunch === true)
      .then(available => { if (!check.signal.aborted) setLocal(available); })
      .catch(() => { if (!check.signal.aborted) setLocal(false); })
      .finally(() => clearTimeout(timer));
    return () => { check.abort(); clearTimeout(timer); };
  }, []);
  const chooseExecutable = useCallback(async () => {
    if (!canConfigure || choosing) return;
    setChoosing(true);
    setConfigureNotice('');
    try {
      const response = await fetch(PS2AE.api, { method: 'POST', mode: 'same-origin', redirect: 'error', cache: 'no-store',
        headers: { 'X-Sanmao-PS2AE': 'configure' } });
      const result = await response.json() as { canLaunch?: unknown; selected?: unknown; message?: unknown };
      if (!response.ok) {
        setConfigureNotice(typeof result.message === 'string' ? result.message : '无法保存 Photoshop 路径，请重试。');
        return;
      }
      if (result.selected === true) {
        const available = result.canLaunch === true;
        setLocal(available);
        setConfigureNotice(available ? '路径已保存到本机，之后会自动直连。' : '路径已保存，但当前直连权限不可用。');
      }
    } catch { setConfigureNotice('无法打开路径选择框，请确认 SANMAO.AI 正在本机运行。'); }
    finally { setChoosing(false); }
  }, [canConfigure, choosing]);
  return { canLaunch: local, canConfigure, choosing, configureNotice, chooseExecutable };
}

type Receipt = { scope: string | null; reply: Ps2AeReply };
const noDraft: readonly ChatFile[] = [];

/** File handles and receipts are ephemeral. Nothing here is serialized into a chat or model request. */
export function usePs2AeFiles(scope: string | null, draft: string, skillId?: string, attachments = noDraft,
  onDelivered?: (used: ChatFile[]) => void,
  onTaskChange?: (task: Ps2AeConversationTask, scope: string | null) => string | null | void,
  showComposerReceipt = true) {
  const invoked = isPs2AeInvocation(draft, skillId);
  const sources = useMemo(createDesignSources, [scope]);
  const originals = useMemo(() => sources.resolve(attachments), [sources, attachments]);
  const current = useRef({ sources, draft, attachments, skillId });
  useEffect(() => { current.current = { sources, draft, attachments, skillId }; }, [sources, draft, attachments, skillId]);
  const summaryCount = attachments.filter(file => isPhotoshopFile({ name: file.name, type: file.mimeType })).length;
  const [selection, setSelection] = useState<{ scope: string | null; files: File[] }>();
  const [result, setResult] = useState<Receipt>();
  const [lastSaved, setLastSaved] = useState<Receipt>();
  const [pending, setPending] = useState('');
  const sending = useRef<AbortController | null>(null);
  useEffect(() => () => sending.current?.abort(), []);
  useEffect(() => { setSelection(current => current?.scope === scope ? current : undefined); }, [scope]);
  const open = useCallback(() => setSelection({ scope, files: originals }), [scope, originals]);
  const take = useCallback((files: ArrayLike<File>) => {
    const { designs, other } = splitDesignFiles(files, invoked);
    if (designs.length) setSelection({ scope, files: [...originals, ...designs] });
    return other;
  }, [invoked, originals, scope]);

  function openFromChat(event: MouseEvent<HTMLElement>) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    if (link?.getAttribute('href') !== PS2AE.page || link.closest('dialog, [data-ps2ae-workbench]')) return;
    event.preventDefault();
    open();
  }

  async function submit(files: File[], settings: Ps2AeSettings = PS2AE_PRESETS.motion) {
    if (sending.current) return;
    const controller = new AbortController();
    sending.current = controller;
    let taskScope = scope;
    const taskId = crypto.randomUUID();
    const startedAt = Date.now();
    const inputFiles = files.map(file => file.name);
    const report = (task: Ps2AeConversationTask) => {
      const resolvedScope = onTaskChange?.(task, taskScope);
      if (resolvedScope !== undefined) taskScope = resolvedScope;
    };
    report({ taskId, status: 'running', inputFiles, startedAt, updatedAt: startedAt });
    setPending(files.length ? `正在准备 ${files.length} 份设计稿。请在 Photoshop 选择保存文件夹，可切换对话查看其他任务。`
      : '请在 Photoshop 选稿。默认保存在原稿旁，可切换对话查看其他任务。');
    setSelection(undefined);
    try {
      const reply = await sendDesigns(files, controller.signal, { settings });
      if (controller.signal.aborted) return;
      const receipt = { scope, reply };
      report({
        taskId,
        status: reply.status === 'completed' ? 'completed' : reply.status === 'partial' ? 'partial' : 'failed',
        inputFiles,
        startedAt,
        updatedAt: Date.now(),
        reply,
      });
      if (reply.outputs?.some(row => row.status !== 'failed')) setLastSaved(receipt);
      setResult(receipt);
      // Never clear a different conversation, a new draft, or text typed alongside the command.
      const latest = current.current;
      const bare = invoked && [PS2AE.command, skillTriggerText(PS2AE.name)].includes(draft.trim().toLowerCase());
      if (onDelivered && (bare || (!draft.trim() && !skillId)) && latest.sources === sources
        && latest.draft === draft && latest.attachments === attachments && latest.skillId === skillId) {
        const used = sources.consumed(attachments, files, reply);
        if (used && (bare || used.length)) onDelivered(used);
      }
    } catch {
      if (!controller.signal.aborted) {
        const reply: Ps2AeReply = { status: 'failed', message: '未收到本机回执，请检查 Photoshop 和保存文件夹后再重试。' };
        report({ taskId, status: 'failed', inputFiles, startedAt, updatedAt: Date.now(), reply });
        setResult({ scope, reply });
      }
    } finally { sending.current = null; setPending(''); }
  }

  const recall = lastSaved && lastSaved.scope === scope && !pending
    ? () => { setSelection(undefined); setResult(lastSaved); } : undefined;
  const visible = result && result.scope === scope ? result.reply : undefined;
  return {
    take, open, openFromChat, remember: sources.remember, count: originals.length,
    canUseDraft: invoked && summaryCount > 0, pending: !!pending, recall: !visible ? recall : undefined,
    selectInPhotoshop: () => submit([]),
    dialog: selection && selection.scope === scope && <DesignDialog files={selection.files} busy={!!pending}
      missing={summaryCount > originals.length} recall={recall} submit={submit}
      change={files => setSelection(files ? { scope, files } : undefined)} />,
    receipt: !showComposerReceipt ? null : pending ? <div role="status" className={styles.result}>{pending}</div>
      : visible ? <Ps2AeResult reply={visible} dismiss={() => setResult(undefined)} /> : null,
    shortcut: invoked && !pending && (!visible || !showComposerReceipt) && <button type="button" className={styles.shortcut} onClick={open}>
      <WorkspaceIcon name="folder" size={15} />{originals.length ? `整理已附的 ${originals.length} 份设计稿` : '选择 PSD / PSB 或使用当前 PS 文档'}
    </button>,
  };
}

type Props = {
  files: File[]; change: (files: File[] | null) => void; submit: (files: File[], settings: Ps2AeSettings) => void;
  busy: boolean; missing: boolean; recall?: () => void;
};
function DesignDialog({ files, change, submit, busy, missing, recall }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const title = useId();
  const availability = usePs2AeAvailability();
  const { canLaunch: local, canConfigure, choosing, configureNotice, chooseExecutable } = availability;
  const [notice, setNotice] = useState('');
  const [settings, setSettings] = useState<Ps2AeSettings>(PS2AE_PRESETS.motion);
  const problem = designBatchProblem(files);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  function add(input: ArrayLike<File>) {
    if (busy || local === false) return;
    const { designs, other } = splitDesignFiles(input, true);
    setNotice(other.length ? '仅支持 PSD / PSB，其他文件未加入。' : '');
    if (designs.length) change([...files, ...designs]);
  }

  return (
    <dialog ref={ref} aria-labelledby={title} className={styles.dialog}
      onCancel={e => { e.preventDefault(); change(null); }} onKeyDown={e => e.stopPropagation()}
      onDragOver={e => e.preventDefault()} onDrop={e => {
        e.preventDefault(); e.stopPropagation(); add(e.dataTransfer.files);
      }}>
      <div className={styles.row}>
        <h2 id={title}>{PS2AE.name}</h2>
        {recall && <button type="button" onClick={recall}>查看上次成品</button>}
      </div>
      <p>每份原稿另存一份分层 PSD，保留所有画板，不覆盖原稿。</p>
      {local && !busy && <>
        <input ref={picker} type="file" hidden multiple accept={PHOTOSHOP_ACCEPT} aria-label="添加设计稿"
          onChange={event => { if (event.target.files) add(event.target.files); event.target.value = ''; }} />
        {files.length > 0 ? <>
          <div className={styles.row}>
            <strong>已选 {files.length} 份 · {formatFileSize(files.reduce((n, file) => n + file.size, 0))}</strong>
            <button type="button" onClick={() => picker.current?.click()}>继续添加</button>
          </div>
          <ul aria-label="已选设计稿">
            {files.map((file, index) => <li key={index}>
              <WorkspaceIcon name="file" size={17} /><bdi>{file.name}</bdi><small>{formatFileSize(file.size)}</small>
              <button type="button" aria-label={`移除 ${file.name}`} onClick={() => {
                setNotice(''); change(files.filter((_, i) => i !== index));
              }}>移除</button>
            </li>)}
          </ul>
        </> : <button className={styles.picker} type="button" onClick={() => picker.current?.click()}>
          <WorkspaceIcon name="folder" size={18} />选择 PSD / PSB，也可拖到这里
        </button>}
        {missing && <p>历史附件只有摘要。如需整理，请重新添加对应原稿。</p>}
        {(problem || notice) && <p role="alert">{problem || notice}</p>}
        <Ps2AeSettingsPanel value={settings} onChange={setSettings} compact />
      </>}
      <p role="status">{busy ? '已有整理任务，请先在 Photoshop 完成上一批。' : local === null ? '正在检查本机连接…'
        : !local && canConfigure ? '当前无法直连。请从本机启动器打开，或选择「定位 Photoshop.exe」指定安装路径。'
          : !local ? '未检测到可直连的 Photoshop。请下载脚本，在 Photoshop 的「文件 → 脚本 → 浏览」中运行并重新选稿。成品默认保存在原稿旁，结果以 Photoshop 报告为准。'
        : files.length ? '确认后请到 Photoshop 选择保存文件夹。仅在本机处理，文件名加 _AE，重名自动编号。'
          : '也可在 Photoshop 选稿或使用当前文档，默认另存到原稿旁。未保存的文档会提示选择位置。'}</p>
      {configureNotice && <p role="status">{configureNotice}</p>}
      <footer>
        <a href={PS2AE.page} data-ps2ae-workbench target="_blank" rel="noreferrer">打开预检工作区</a>
        <button type="button" onClick={() => change(null)}>{local === false || busy ? '关闭' : '取消'}</button>
        {canConfigure && <button type="button" disabled={choosing || busy} onClick={() => void chooseExecutable()}>
          {choosing ? '正在选择…' : local ? '更换 Photoshop 路径' : '定位 Photoshop.exe'}
        </button>}
        {!busy && (local === false ? <a className={styles.primary} href={`${PS2AE.api}?asset=photoshop`} download={PS2AE_ASSETS.photoshop}>下载 Photoshop 脚本</a>
          : <button type="button" className={styles.primary} disabled={!local || !!problem} onClick={() => submit(files, settings)}>
            {files.length ? '交给 Photoshop 整理' : '在 Photoshop 中选稿'}
          </button>)}
      </footer>
    </dialog>
  );
}
