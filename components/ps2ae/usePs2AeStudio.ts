'use client';

import { useEffect, useRef, useState } from 'react';
import { designBatchProblem, designIdentityHint, sendDesigns, splitDesignFiles } from '@/lib/ps2ae/client';
import { PS2AE_DEFAULT, type Ps2AeMove, type Ps2AePlan, type Ps2AePreview, type Ps2AeRule, type Ps2AeSettings } from '@/packages/contracts/ps2ae-motion';
import type { Ps2AeReply } from '@/packages/contracts/ps2ae';
import type { ImportHistory } from './Ps2AeImport';

type Proof = {
  preview: Ps2AePreview;
  current: boolean;
  move?: Ps2AeMove;
  settings: Ps2AeSettings;
  rules: Ps2AeRule[];
};
export type StudioDraft = {
  settings: Ps2AeSettings;
  rules: Ps2AeRule[];
  proof?: Proof;
  baseline?: Ps2AePreview;
  selectedId?: number;
  filter: { query: string; type: string };
  tab: 'layers' | 'settings';
};
type SourceChange = {
  next: File[] | 'current';
  message: string;
  action: string;
  duplicate?: boolean;
};
type Action = 'check' | 'readCurrent' | 'refresh' | 'move' | 'save' | 'choose';
export type Delivery = { reply: Ps2AeReply; original?: string; history: ImportHistory };
export type DeliveryArchive = { last?: Delivery; remember: (delivery: Delivery) => void };

export type PickerSelection = { files: File[]; change?: SourceChange };

// A single native selection can contain different designs with the same metadata.
// Compare only with earlier picks and let the user explicitly keep both.
export function chooseDesigns(files: File[], incoming: File[], append = true, ruleCount = 0): PickerSelection {
  const next = append ? [...files, ...incoming] : incoming;
  if (!files.length || (!append && (files.length !== 1 || incoming.length !== 1))) return { files: next };
  const known = new Set(files.map(designIdentityHint));
  const unique = incoming.filter(file => !known.has(designIdentityHint(file)));
  const repeated = incoming.length - unique.length;
  if (!repeated) return { files: next };
  const held = unique.length && ruleCount ? '本次添加尚未生效。' : '已保留原选稿。';
  return {
    files: unique.length && !ruleCount ? [...files, ...unique] : files,
    change: {
      next, action: append ? '仍然添加' : '仍然更换', duplicate: true,
      message: `${repeated} 份稿件与已选文件同名，大小和修改时间相同。${held}` +
        (ruleCount ? `继续会清除 ${ruleCount} 项单独设置。` : ''),
    },
  };
}

/** Transient UI state. No preview, original, or file handle is persisted in browser storage. */
export function usePs2AeStudio(initialFiles: File[] = [], options: {
  draft?: StudioDraft; archive?: DeliveryArchive; change?: SourceChange;
} = {}) {
  const { draft, archive } = options;
  const [files, setFiles] = useState<File[]>(initialFiles);
  const [settings, setSettings] = useState<Ps2AeSettings>(draft?.settings ?? PS2AE_DEFAULT);
  const [proof, setProof] = useState<Proof | undefined>(draft?.proof);
  const [baseline, setBaseline] = useState<Ps2AePreview | undefined>(draft?.baseline);
  const [rules, setRules] = useState<Ps2AeRule[]>(draft?.rules ?? []);
  const [selectedId, setSelectedId] = useState<number | undefined>(draft?.selectedId);
  const [tab, setTab] = useState<StudioDraft['tab']>(draft?.tab ?? 'settings');
  const [filter, setFilter] = useState(draft?.filter ?? { query: '', type: 'all' });
  const [change, setChange] = useState<SourceChange | undefined>(options.change);
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState('');
  const [receipt, setReceipt] = useState<(Delivery & { recalled?: true })>();
  const [localLast, setLocalLast] = useState<Delivery>();
  const last = archive ? archive.last : localLast;
  const remember = archive?.remember ?? setLocalLast;
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const problem = designBatchProblem(files);
  const saved = !receipt?.recalled && receipt?.reply.outputs?.some(row => row.status === 'optimized' || row.status === 'cleanup');
  const nameCounts = new Map<string, number>();
  for (const file of files) nameCounts.set(file.name, (nameCounts.get(file.name) ?? 0) + 1);
  const selected = proof?.preview.layers.find(layer => layer.id === selectedId);
  const stale = !!proof && (Object.entries(settings).some(([key, value]) => proof.settings[key as keyof Ps2AeSettings] !== value) ||
    rules.length !== proof.rules.length || rules.some(rule => !proof.rules.some(old => old.id === rule.id && old.action === rule.action)));
  // Both the quick picker and the layer editor export these settings. A trial move never enters the saved PSD.
  const savePlan: Ps2AePlan = {
    settings, ...(proof?.current && { current: true }), ...(proof && { revision: proof.preview.revision }),
    ...(proof && rules.length && { rules }),
  };
  function clearProof() {
    setProof(undefined);
    setSelectedId(undefined);
    setFilter({ query: '', type: 'all' });
    setRules([]);
    setTab('settings');
  }
  function replace(next: File[]) {
    if (active.current) return;
    // A previous opt-in to save covered pixels must not silently follow an unrelated design.
    const resetMasks = settings.splitMasks && (files.length || proof?.current) &&
      (!next.length || next.some(file => !files.includes(file)));
    if (resetMasks) setSettings({ ...settings, splitMasks: false });
    clearProof();
    setChange(undefined);
    setNotice(resetMasks && next.length ? '选稿已变更，新稿默认保留蒙版外观。' : '');
    setReceipt(undefined);
    setFiles(next);
  }
  // A replacement, but never a trial or a cancelled picker, can discard single-layer choices.
  function changeSource(next: File[] | 'current', action: string) {
    if (active.current) return;
    if (rules.length && !saved) {
      setChange({ next, action, message: `${action}会清除 ${rules.length} 项单独设置。` });
    } else if (next === 'current') void run('readCurrent');
    else replace(next);
  }
  function add(input: ArrayLike<File>, append = false) {
    if (active.current) return;
    const { designs, other } = splitDesignFiles(input, true);
    if (designs.length) {
      const next = chooseDesigns(files, designs, append, saved ? 0 : rules.length);
      if (next.files !== files) changeSource(next.files, append && files.length ? '改为批量整理' : '更换原稿');
      if (next.change) setChange(next.change);
    }
    if (other.length) setNotice('只接受 PSD 和 PSB，其他文件已忽略。');
  }
  function confirmChange() {
    if (!change || active.current) return;
    setChange(undefined);
    if (change.next === 'current') void run('readCurrent');
    else replace(change.next);
  }
  function pick(id: number) {
    if (active.current) return;
    setSelectedId(id);
    setTab('layers');
  }
  async function run(action: Action, move?: Ps2AeMove) {
    if (active.current) return;
    const choosing = action === 'choose';
    const inspect = action !== 'save' && !choosing;
    const current = action === 'readCurrent' || (!choosing && !!proof?.current);
    const inputs = choosing || current ? [] : files;
    const prior = action === 'readCurrent' || choosing ? undefined : proof;
    if (!choosing && !current && (!inputs.length || problem || (inspect && inputs.length !== 1))) return;
    const applied = prior ? rules : [];
    const readSettings = action === 'readCurrent' && settings.splitMasks && (files.length || proof)
      ? { ...settings, splitMasks: false } : settings;
    const plan: Ps2AePlan = {
      ...(prior ? savePlan : { settings: readSettings, ...(current && { current: true }) }),
      ...(inspect && { inspect: true }), ...(move && { move }),
    };
    const controller = new AbortController();
    active.current = controller;
    setChange(undefined);
    setNotice('');
    setReceipt(undefined);
    setPending(inspect ? (move ? (move.mask === 'disable' ? '正在临时副本上停用蒙版…' : move.hide ? '正在临时副本中隐藏所选内容…' : 'Photoshop 正在临时副本上试移…') : '正在读取原稿画面和图层…') :
      choosing ? '请在 Photoshop 中选稿并完成整理。' : current ? '正在另存当前文档，未保存的文档会提示选择位置。' :
        '请在 Photoshop 中选择保存文件夹，完成后会在这里显示结果。');
    try {
      const reply = await sendDesigns(inputs, controller.signal, plan);
      if (controller.signal.aborted) return;
      if (reply.status === 'cancelled') {
        setNotice(!inspect && !choosing ? '已取消保存，选稿和分层设置已保留。' : reply.message);
        return;
      }
      if (inspect) {
        if (reply.status !== 'inspected' || !reply.preview) {
          setNotice(reply.outputs?.[0]?.detail || reply.message || '未能读取图层，可重试或直接另存。');
          return;
        }
        if (current) setFiles([]);
        setRules(applied);
        setSettings(plan.settings);
        setProof({ preview: reply.preview, current, move, settings: plan.settings, rules: applied });
        setSelectedId(prior ? selectedId : undefined);
        if (!prior) {
          setFilter({ query: '', type: 'all' });
          setTab(action === 'readCurrent' && settings.mode === 'fidelity' ? 'settings' : 'layers');
        }
      } else {
        const delivery: Delivery = { reply, original: prior?.preview.image, history: new Map() };
        setReceipt(delivery);
        if (reply.outputs?.some(item => item.status !== 'failed')) remember(delivery);
      }
    } catch {
      if (!controller.signal.aborted) setNotice('本机连接中断，请先查看 Photoshop 和保存文件夹。');
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setPending('');
    }
  }
  return { files, saved, sameName: (file: File) => (nameCounts.get(file.name) ?? 0) > 1,
    replace, add, changeSource, change, confirmChange, dismissChange: () => setChange(undefined),
    proof, clearProof, baseline, setBaseline, settings, setSettings,
    rules, setRules, selected, pick, tab, setTab, filter, setFilter, stale, notice: problem || notice, problem, pending,
    draft: { settings, rules, proof, baseline, selectedId, filter, tab } satisfies StudioDraft,
    run, savePlan, receipt, close: () => setReceipt(undefined), recall: last && !receipt ? () => setReceipt({ ...last, recalled: true }) : undefined };
}
