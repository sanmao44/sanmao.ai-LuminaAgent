'use client';

import { createClientUuid } from '@/lib/client-id';
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import WorkspaceIcon from '@/components/WorkspaceIcon';
import { PS2AE, PS2AE_ASSETS, type Ps2AeConversationTask, type Ps2AeReply } from '@/packages/contracts/ps2ae';
import { PHOTOSHOP_ACCEPT, isPhotoshopFile } from '@/packages/contracts/photoshop';
import { isPs2AeInvocation } from '@/packages/agent-core/ps2ae-request';
import type { ChatFile } from '@/lib/client-history';
import { formatFileSize } from '@/lib/chat-file-preview';
import { skillTriggerText } from '@/lib/skill-picker';
import { createDesignSources, isLocalDesignHost, sendDesigns, splitDesignFiles } from '@/lib/ps2ae/client';
import Ps2AeResult from './Ps2AeResult';
import Ps2AeSource, { SourceChangeNotice } from './Ps2AeSource';
import { PS2AE_DEFAULT, type Ps2AePlan } from '@/packages/contracts/ps2ae-motion';
import { chooseDesigns, usePs2AeStudio, type Delivery, type DeliveryArchive, type PickerSelection, type StudioDraft } from './usePs2AeStudio';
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

const Workspace = lazy(() => import('./Ps2AeWorkbench').then(module => ({ default: module.Ps2AeWorkspace })));

function plainClick(event: MouseEvent<HTMLElement>) {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

type Receipt = Delivery & { scope: string | null; taskId?: string };
type Selection = PickerSelection & { scope: string | null; workbench?: boolean; draft?: StudioDraft };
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
  const owner = useId();
  const [selection, setSelection] = useState<Selection>();
  const [resume, setResume] = useState<Selection & { taskId: string }>();
  const [result, setResult] = useState<Receipt>();
  const [lastSaved, setLastSaved] = useState<Receipt>();
  const [pending, setPending] = useState('');
  const sending = useRef<AbortController | null>(null);
  useEffect(() => () => sending.current?.abort(), []);
  useEffect(() => { setSelection(current => current?.scope === scope ? current : undefined); }, [scope]);
  useEffect(() => {
    if (resume && resume.scope !== scope) setResume(undefined);
  }, [scope, resume]);
  const open = useCallback(() => setSelection({ scope, files: originals }), [scope, originals]);
  const take = useCallback((files: ArrayLike<File>) => {
    const { designs, other } = splitDesignFiles(files, invoked);
    if (designs.length) setSelection({ scope, ...chooseDesigns(originals, designs) });
    return other;
  }, [invoked, originals, scope]);

  // Only the navigation marker enters history. Files and chat drafts stay in this tab's live UI.
  useEffect(() => {
    function restore(event: PopStateEvent) {
      const active = event.state?.ps2aeWorkbench === owner && location.pathname === PS2AE.page;
      setSelection(current => active
        ? { scope, files: current?.scope === scope ? current.files : [], workbench: true }
        : current?.workbench ? { ...current, workbench: false } : current);
    }
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [owner, scope]);

  function enterWorkspace(event: MouseEvent<HTMLAnchorElement>) {
    if (!plainClick(event)) return;
    event.preventDefault();
    if (!selection || selection.workbench) return;
    window.history.pushState({ ps2aeWorkbench: owner }, '', PS2AE.page);
    setSelection({ ...selection, workbench: true });
  }

  function openFromChat(event: MouseEvent<HTMLElement>) {
    if (!plainClick(event)) return;
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    if (link?.getAttribute('href') !== PS2AE.page || link.closest('dialog, [data-ps2ae-workbench]')) return;
    event.preventDefault();
    if (resume && resume.scope === scope && link.dataset.ps2aeResume === resume.taskId) {
      setSelection(resume);
      setResume(undefined);
    } else open();
  }

  async function submit(files: File[], plan: Ps2AePlan = { settings: PS2AE_DEFAULT }, snapshot?: StudioDraft) {
    if (sending.current) return;
    const controller = new AbortController();
    sending.current = controller;
    let taskScope = scope;
    const taskId = createClientUuid();
    const startedAt = Date.now();
    const inputFiles = files.map(file => file.name);
    const report = (task: Ps2AeConversationTask) => {
      const resolvedScope = onTaskChange?.(task, taskScope);
      if (resolvedScope !== undefined) taskScope = resolvedScope;
    };
    report({ taskId, status: 'running', inputFiles, startedAt, updatedAt: startedAt });
    setPending(plan.current ? '正在另存 PS 当前文档，未保存的文档会提示选择位置。' : files.length ? `正在准备 ${files.length} 份设计稿。请在 Photoshop 选择保存文件夹，可切换对话查看其他任务。`
      : '请在 Photoshop 选稿。默认保存在原稿旁，可切换对话查看其他任务。');
    setSelection(undefined);
    setResume(undefined);
    try {
      const reply = await sendDesigns(files, controller.signal, plan);
      if (controller.signal.aborted) return;
      const receipt: Receipt = { scope: taskScope, reply, taskId, history: new Map() };
      // Keep only the latest cancelled draft in this live conversation, never on the task.
      if (reply.status === 'cancelled' && snapshot && (files.length || plan.current)) {
        setResume({ scope: taskScope, files, draft: snapshot, taskId });
      }
      report({
        taskId,
        status: reply.status === 'completed' || reply.status === 'partial' || reply.status === 'cancelled' ? reply.status : 'failed',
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
        setResult({ scope: taskScope, reply, history: new Map() });
      }
    } finally { sending.current = null; setPending(''); }
  }

  const saved = lastSaved?.scope === scope && !pending ? lastSaved : undefined;
  function recallTask() {
    const card = saved?.taskId && !showComposerReceipt && document.getElementById(`ps2ae-result-${saved.taskId}`);
    if (!card) return false;
    setSelection(undefined);
    requestAnimationFrame(() => {
      card.focus({ preventScroll: true });
      card.scrollIntoView({ block: 'center' });
    });
    return true;
  }
  const visible = result && result.scope === scope ? result.reply : undefined;
  return {
    take, open, openFromChat, remember: sources.remember, count: originals.length,
    canUseDraft: invoked && summaryCount > 0, pending: !!pending,
    selectInPhotoshop: () => submit([]),
    dialog: selection && selection.scope === scope && <DesignDialog selection={selection} busy={!!pending}
      enterWorkspace={enterWorkspace}
      archive={{ last: saved, remember: delivery => setLastSaved({ scope, ...delivery }) }}
      missing={summaryCount > originals.length} recallTask={recallTask} submit={submit}
      close={() => setSelection(undefined)} />,
    receipt: !showComposerReceipt ? null : pending ? <div role="status" className={styles.result}>{pending}</div>
      : visible ? <Ps2AeResult reply={visible} taskId={result?.taskId} history={result?.history} dismiss={() => setResult(undefined)} /> : null,
    shortcut: invoked && !pending && (!visible || !showComposerReceipt) && <button type="button" className={styles.shortcut} onClick={open}>
      <WorkspaceIcon name="folder" size={15} />{originals.length ? `整理已附的 ${originals.length} 份设计稿` : '选择 PSD / PSB 或使用当前 PS 文档'}
    </button>,
  };
}

type Props = {
  selection: Selection; close: () => void; submit: (files: File[], plan: Ps2AePlan, snapshot: StudioDraft) => void;
  busy: boolean; missing: boolean; archive: DeliveryArchive; recallTask: () => boolean;
  enterWorkspace: (event: MouseEvent<HTMLAnchorElement>) => void;
};
function DesignDialog({ selection, close, submit, busy, missing, archive, recallTask, enterWorkspace }: Props) {
  const { workbench = false } = selection;
  const ref = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const title = useId();
  const availability = usePs2AeAvailability();
  const { canLaunch: local, canConfigure, choosing, configureNotice, chooseExecutable } = availability;
  const studio = usePs2AeStudio(selection.files, { draft: selection.draft, archive, change: selection.change });
  const { files, settings, proof, rules, pending, problem, notice } = studio;
  const current = proof?.current;
  const saved = studio.saved;
  useEffect(() => {
    if (!workbench && studio.receipt?.recalled) studio.close();
  }, [workbench, studio.receipt?.recalled, studio.close]);
  const single = local && !busy && !problem && (files.length === 1 || current);
  function editLayers(event: MouseEvent<HTMLAnchorElement>) {
    if (!plainClick(event)) return;
    enterWorkspace(event);
    if (!single || pending || choosing || studio.receipt) return;
    if (proof) studio.setTab('layers');
    else void studio.run('check');
  }
  useEffect(() => {
    const dialog = ref.current!;
    const previousTitle = document.title;
    if (workbench) document.title = `${PS2AE.name} · SANMAO.AI`;
    dialog.showModal();
    return () => {
      dialog.close();
      if (workbench) document.title = previousTitle;
    };
  }, [workbench]);

  if (workbench) {
    return createPortal(<dialog ref={ref} aria-label="PS → AE 动画分层" className={styles.workspace}
      onCancel={e => e.preventDefault()} onKeyDown={e => e.stopPropagation()}
      onDragOver={e => e.stopPropagation()} onDrop={e => e.stopPropagation()}>
      <Suspense fallback={<p role="status">正在打开分层工作区…</p>}>
        <Workspace availability={availability} studio={studio} onBack={() => window.history.back()} />
      </Suspense>
    </dialog>, document.body);
  }

  return (
    <dialog ref={ref} aria-labelledby={title} className={styles.dialog}
      onCancel={e => { e.preventDefault(); if (!pending) close(); }} onKeyDown={e => e.stopPropagation()}
      onDragOver={e => e.preventDefault()} onDrop={e => {
        e.preventDefault(); e.stopPropagation(); if (local && !busy && !choosing) studio.add(e.dataTransfer.files, !current);
      }}>
      <div className={styles.row}>
        <h2 id={title}>{PS2AE.name}</h2>
        {studio.recall && !busy && !pending && <a data-ps2ae-last href={PS2AE.page} onClick={event => {
          if (!plainClick(event)) return;
          if (!files.length && !proof && settings === PS2AE_DEFAULT && recallTask()) { event.preventDefault(); return; }
          enterWorkspace(event);
          studio.recall?.();
        }}>查看上次成品</a>}
      </div>
      <p>另存分层 PSD 后，可直接发送到 AE。原稿保持不变。</p>
      {local && !busy && !pending && <>
        <input ref={picker} type="file" hidden multiple accept={PHOTOSHOP_ACCEPT} aria-label="添加设计稿"
          onChange={event => { if (event.target.files) studio.add(event.target.files, true); event.target.value = ''; }} />
        {current ? <ul aria-label="已选设计稿">
          <li><WorkspaceIcon name="file" size={17} /><bdi>{proof.preview.name}</bdi><small>PS 当前文档</small>
            <button type="button" onClick={() => studio.changeSource([], '移除原稿')}>移除</button></li>
        </ul> : files.length > 0 ? <>
          <div className={styles.row}>
            <strong>已选 {files.length} 份 · {formatFileSize(files.reduce((n, file) => n + file.size, 0))}</strong>
            <button type="button" onClick={() => picker.current?.click()}>继续添加</button>
          </div>
          <ul aria-label="已选设计稿">
            {files.map((file, index) => <li key={index}>
              <Ps2AeSource file={file} index={index} sameName={studio.sameName(file)} />
              <button type="button" aria-label={`移除 ${file.name}`} onClick={() => studio.changeSource(files.filter((_, i) => i !== index), '移除原稿')}>移除</button>
            </li>)}
          </ul>
        </> : <button className={styles.picker} type="button" onClick={() => picker.current?.click()}>
          <WorkspaceIcon name="folder" size={18} />选择 PSD / PSB，也可拖到这里
        </button>}
        {missing && <p>历史附件只有摘要。如需整理，请重新添加对应原稿。</p>}
        <SourceChangeNotice studio={studio} />
        {notice && <p role="alert">{notice}</p>}
        <Ps2AeSettingsPanel value={settings} onChange={value => { studio.close(); studio.setSettings(value); }} compact />
        {rules.some(rule => rule.action === 'matte') && !settings.splitMasks &&
          <p>已指定独立遮罩，副本会包含被遮住的原图。</p>}
      </>}
      <p role="status">{pending || (busy ? '已有整理任务，请先在 Photoshop 完成上一批。' : local === null ? '正在检查本机连接…'
        : !local && canConfigure ? '当前无法直连。请从本机启动器打开，或选择「定位 Photoshop.exe」指定安装路径。'
          : !local ? '未检测到可直连的 Photoshop。请下载脚本，在 Photoshop 的「文件 → 脚本 → 浏览」中运行并重新选稿。成品默认保存在原稿旁，结果以 Photoshop 报告为准。'
        : saved ? '已另存分层 PSD，可打开整理结果发送到 AE。'
        : current ? '另存到原稿旁，未保存的文档会提示选择位置。'
        : files.length ? '请在 Photoshop 选择保存文件夹。重名自动编号。'
          : '也可在 Photoshop 选稿，默认另存到原稿旁。')}</p>
      {configureNotice && <p role="status">{configureNotice}</p>}
      <footer>
        {saved ? <button type="button" onClick={studio.close}>继续调整</button> :
        <a href={PS2AE.page} data-ps2ae-workbench onClick={editLayers}
          title={single ? '读取图层，指定要保留的部件或单独拆出蒙版' : '可读取 PS 当前文档或使用脚本'}>
          {studio.receipt ? '查看整理结果' : single ? rules.length ? '已指定 ' + rules.length + ' 层' : '指定分层' : '分层工作区'}
        </a>}
        <button type="button" disabled={!!pending} onClick={close}>{local === false || busy || saved ? '关闭' : '取消'}</button>
        {!local && canConfigure && <button type="button" disabled={choosing || busy || !!pending} onClick={() => void chooseExecutable()}>
          {choosing ? '正在选择…' : '定位 Photoshop.exe'}
        </button>}
        {!busy && (saved ? <a className={styles.primary} href={PS2AE.page} data-ps2ae-workbench onClick={enterWorkspace}>查看整理结果</a>
          : local === false ? <a className={styles.primary} href={`${PS2AE.api}?asset=photoshop`} download={PS2AE_ASSETS.photoshop}>下载 Photoshop 脚本</a>
          : <button type="button" className={styles.primary} disabled={!local || choosing || !!pending || !!problem} onClick={() => submit(files, studio.savePlan, studio.draft)}>
            {files.length || current ? '另存分层 PSD' : '在 Photoshop 中选稿'}
          </button>)}
      </footer>
    </dialog>
  );
}
