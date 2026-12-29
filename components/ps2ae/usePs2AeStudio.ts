'use client';

import { useEffect, useRef, useState } from 'react';
import { designBatchProblem, sendDesigns, splitDesignFiles } from '@/lib/ps2ae/client';
import { PS2AE_PRESETS, type Ps2AeMove, type Ps2AePlan, type Ps2AePreview, type Ps2AeRule, type Ps2AeSettings } from '@/packages/contracts/ps2ae-motion';
import type { Ps2AeReply } from '@/packages/contracts/ps2ae';

type Proof = {
  preview: Ps2AePreview;
  current: boolean;
  move?: Ps2AeMove;
  settings: Ps2AeSettings;
  rules: Ps2AeRule[];
};
type Action = 'check' | 'readCurrent' | 'refresh' | 'move' | 'save' | 'choose';
type Delivery = { reply: Ps2AeReply; original?: string };

/** Transient UI state. No preview, original, or file handle is persisted in browser storage. */
export function usePs2AeStudio() {
  const [files, setFiles] = useState<File[]>([]);
  const [settings, setSettings] = useState<Ps2AeSettings>(PS2AE_PRESETS.motion);
  const [proof, setProof] = useState<Proof>();
  const [baseline, setBaseline] = useState<Ps2AePreview>();
  const [rules, setRules] = useState<Ps2AeRule[]>([]);
  const [selectedId, setSelectedId] = useState<number>();
  const [tab, setTab] = useState<'layers' | 'settings'>('settings');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState('');
  const [receipt, setReceipt] = useState<Delivery>();
  const [last, setLast] = useState<Delivery>();
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const problem = designBatchProblem(files);
  const selected = proof?.preview.layers.find(layer => layer.id === selectedId);
  const stale = !!proof && (settings !== proof.settings || rules !== proof.rules);
  function clearProof() {
    setProof(undefined);
    setSelectedId(undefined);
    setRules([]);
    setTab('settings');
  }
  function replace(next: File[]) {
    if (active.current) return;
    clearProof();
    setNotice('');
    setReceipt(undefined);
    setFiles(next);
  }
  function add(input: ArrayLike<File>, append = false) {
    if (active.current) return;
    const { designs, other } = splitDesignFiles(input, true);
    if (designs.length) replace(append ? [...files, ...designs] : designs);
    if (other.length) setNotice('只接受 PSD 和 PSB，其他文件已忽略。');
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
    const plan: Ps2AePlan = {
      settings, ...(current && { current: true }), ...(inspect && { inspect: true }), ...(move && { move }),
      ...(prior && { revision: prior.preview.revision }), ...(applied.length && { rules: applied }),
    };
    const controller = new AbortController();
    active.current = controller;
    setNotice('');
    setReceipt(undefined);
    setPending(inspect ? (move ? (move.hide ? '正在临时副本中隐藏所选内容…' : 'Photoshop 正在临时副本上试移…') : '正在读取原稿画面和图层…') :
      choosing ? '请在 Photoshop 中选稿并完成整理。' : current ? '正在另存当前文档，未保存的文档会提示选择位置。' :
        '请在 Photoshop 中选择保存文件夹，完成后会在这里显示结果。');
    try {
      const reply = await sendDesigns(inputs, controller.signal, plan);
      if (controller.signal.aborted) return;
      if (inspect) {
        if (reply.status !== 'inspected' || !reply.preview) {
          setNotice(reply.outputs?.[0]?.detail || reply.message || '未收到预检画面。');
          return;
        }
        if (current) setFiles([]);
        setRules(applied);
        setProof({ preview: reply.preview, current, move, settings, rules: applied });
        setSelectedId(prior ? selectedId : undefined);
        setTab('layers');
      } else {
        const delivery = { reply, original: prior?.preview.image };
        setReceipt(delivery);
        if (reply.outputs?.some(item => item.status !== 'failed')) setLast(delivery);
      }
    } catch {
      if (!controller.signal.aborted) setNotice('本机连接中断，请先查看 Photoshop 和保存文件夹。');
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setPending('');
    }
  }
  return { files, replace, add, proof, clearProof, baseline, setBaseline, settings, setSettings,
    rules, setRules, selected, pick, tab, setTab, stale, notice: problem || notice, problem, pending,
    run, receipt, close: () => setReceipt(undefined), recall: last && !receipt ? () => setReceipt(last) : undefined };
}
