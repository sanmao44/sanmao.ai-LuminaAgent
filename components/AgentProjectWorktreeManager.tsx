'use client';

import { useEffect, useState } from 'react';
import type { AgentProjectWorktreeDiffResult, AgentProjectWorktreeListResult } from '@/packages/contracts/project-worktree';
import styles from './AgentProjectWorktreeManager.module.css';

type WorktreeAction = 'inspect' | 'cleanup';

export default function AgentProjectWorktreeManager({
  directory,
  open,
  canRequestActions,
  onPrepareAction,
}: {
  directory: string;
  open: boolean;
  canRequestActions: boolean;
  onPrepareAction?: (action: WorktreeAction, worktreeKey: string) => void;
}) {
  const [worktrees, setWorktrees] = useState<AgentProjectWorktreeListResult['worktrees']>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pendingCleanup, setPendingCleanup] = useState('');
  const [truncated, setTruncated] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [selectedDiffKey, setSelectedDiffKey] = useState('');
  const [diffResult, setDiffResult] = useState<AgentProjectWorktreeDiffResult | null>(null);
  const [diffLoadingKey, setDiffLoadingKey] = useState('');
  const [diffError, setDiffError] = useState('');

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setPendingCleanup('');
    void fetch(`/api/agent/worktrees?directory=${encodeURIComponent(directory)}`, {
      cache: 'no-store',
      signal: controller.signal,
    }).then(async (response) => {
      const body = await response.json().catch(() => null) as AgentProjectWorktreeListResult | { message?: string; error?: string } | null;
      if (!response.ok || !body || !('worktrees' in body) || body.ok !== true
        || !Array.isArray(body.worktrees) || typeof body.truncated !== 'boolean'
        || body.worktrees.some((item) => !item || typeof item.key !== 'string' || !/^[a-f\d]{24}$/u.test(item.key)
          || typeof item.worktreePath !== 'string' || typeof item.branch !== 'string'
          || typeof item.clean !== 'boolean' || !Number.isInteger(item.changedCount) || item.changedCount < 0)) {
        const message = body && 'message' in body ? body.message : body && 'error' in body ? body.error : undefined;
        throw new Error(message || '隔离 worktree 列表读取失败。');
      }
      if (!controller.signal.aborted) {
        setWorktrees(body.worktrees);
        setTruncated(body.truncated);
      }
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '隔离 worktree 列表读取失败。');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [directory, open, refreshVersion]);

  useEffect(() => {
    if (!open || !selectedDiffKey) return;
    const controller = new AbortController();
    setDiffResult(null);
    setDiffError('');
    setDiffLoadingKey(selectedDiffKey);
    void fetch(`/api/agent/worktrees?directory=${encodeURIComponent(directory)}&worktreeKey=${encodeURIComponent(selectedDiffKey)}`, {
      cache: 'no-store',
      signal: controller.signal,
    }).then(async (response) => {
      const body = await response.json().catch(() => null) as AgentProjectWorktreeDiffResult | { message?: string; error?: string } | null;
      if (!response.ok || !body || !('worktreeKey' in body) || body.ok !== true
        || body.worktreeKey !== selectedDiffKey || typeof body.diff !== 'string'
        || !Number.isInteger(body.changedCount) || body.changedCount < 0
        || !Number.isInteger(body.untrackedCount) || body.untrackedCount < 0 || typeof body.truncated !== 'boolean') {
        const message = body && 'message' in body ? body.message : body && 'error' in body ? body.error : undefined;
        throw new Error(message || '隔离 worktree 差异读取失败。');
      }
      if (!controller.signal.aborted) setDiffResult(body);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setDiffError(cause instanceof Error ? cause.message : '隔离 worktree 差异读取失败。');
    }).finally(() => {
      if (!controller.signal.aborted) setDiffLoadingKey('');
    });
    return () => controller.abort();
  }, [directory, open, selectedDiffKey, refreshVersion]);

  if (!open) return null;

  return <section id="agent-project-worktree-manager" className={styles.manager} aria-label="隔离 worktree 管理" aria-busy={loading}>
    <header className={styles.header}>
      <div>
        <strong>隔离 worktree</strong>
        <small>只列出当前授权项目中 SANMAO 创建且归属可核验的隔离区。</small>
      </div>
      <button type="button" className={styles.refresh} disabled={loading} onClick={() => setRefreshVersion((current) => current + 1)}>
        {loading ? '读取中…' : '刷新'}
      </button>
    </header>

    {error && <p className={styles.error} role="status">{error}</p>}
    {!error && loading && <p className={styles.muted} role="status">正在检查隔离区状态…</p>}
    {!error && !loading && worktrees.length === 0 && <p className={styles.muted}>当前项目没有可核验的 Agent worktree。</p>}
    {worktrees.length > 0 && <ul className={styles.list}>
      {worktrees.map((worktree) => <li className={styles.item} key={worktree.key}>
        <div className={styles.details}>
          <strong>{worktree.worktreePath}</strong>
          <small>{worktree.clean ? '干净，可安全回收' : `有 ${worktree.changedCount || '未核实'} 项未提交变更，已保留`}</small>
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} aria-expanded={selectedDiffKey === worktree.key}
            aria-controls={`agent-worktree-diff-${worktree.key}`}
            onClick={() => setSelectedDiffKey((current) => current === worktree.key ? '' : worktree.key)}>
            {selectedDiffKey === worktree.key ? '收起差异' : '查看差异'}
          </button>
          {!worktree.clean && canRequestActions && onPrepareAction && <button type="button" className={styles.secondary}
            onClick={() => onPrepareAction('inspect', worktree.key)}>让 Agent 检查</button>}
          {worktree.clean && canRequestActions && onPrepareAction && <button type="button" className={styles.danger}
            onClick={() => setPendingCleanup(worktree.key)}>清理…</button>}
        </div>
        {selectedDiffKey === worktree.key && <div id={`agent-worktree-diff-${worktree.key}`} className={styles.diffPanel}>
          {diffLoadingKey === worktree.key && <p className={styles.muted} role="status">正在读取差异…</p>}
          {diffError && diffLoadingKey !== worktree.key && <p className={styles.error} role="status">{diffError}</p>}
          {diffResult?.worktreeKey === worktree.key && <>
            <p className={styles.note}>{diffResult.truncated ? '至少读取到' : '共检查'} {diffResult.changedCount} 项变更。</p>
            {diffResult.diff
              ? <pre className={styles.diffPreview}>{diffResult.diff}</pre>
              : <p className={styles.muted}>当前没有已跟踪文件差异。</p>}
            {diffResult.untrackedCount > 0 && <p className={styles.note}>另有 {diffResult.untrackedCount} 个未跟踪文件；文件内容未载入预览。</p>}
            {diffResult.truncated && <p className={styles.note}>预览结果可能已截断，完整内容仍保留在隔离区。</p>}
          </>}
        </div>}
        {pendingCleanup === worktree.key && <div className={styles.confirm}>
          <p>只回收这个干净的隔离目录，分支会保留。确认后会先生成输入草稿，发送后再按当前 AgentRun 权限执行。</p>
          <div className={styles.actions}>
            <button type="button" className={styles.danger} onClick={() => onPrepareAction?.('cleanup', worktree.key)}>确认并准备请求</button>
            <button type="button" className={styles.secondary} onClick={() => setPendingCleanup('')}>取消</button>
          </div>
        </div>}
      </li>)}
    </ul>}
    {truncated && <p className={styles.note}>仅显示前 50 个隔离区，请清理后刷新。</p>}
    {!canRequestActions && <p className={styles.note}>当前项目为只读；Agent worktree 操作不可用。</p>}
    <p className={styles.note}>有未提交内容的隔离区不会出现在回收确认中；请先检查、应用或恢复。</p>
  </section>;
}
