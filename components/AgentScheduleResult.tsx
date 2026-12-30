'use client';

import { createClientUuid } from '@/lib/client-id';
import { useEffect, useMemo, useState } from 'react';
import type { AgentAssistantRunInputRequest, AgentAssistantRunReply } from '@/packages/contracts/agent';
import type { AgentSchedule, AgentScheduleOccurrence } from '@/packages/contracts/agent-schedule';
import { agentSearchSourceLinks } from '@/packages/contracts/agent-search';
import { scheduleResultText } from '@/packages/task-runtime/agent-schedule';
import { agentGeneratedChatFiles, sendAssistantRunGuidance } from '@/lib/agent-client';
import { downloadChatFile } from '@/lib/agent/chat-file-download';
import { readStoredApproval } from '@/lib/agent/stored-approval';
import AgentApprovalCard from './AgentApprovalCard';
import AgentPlanProposalMessage from './AgentPlanProposalMessage';
import AssistantMarkdown from './AssistantMarkdown';
import { useScheduleInbox } from './AgentScheduleInbox';
import { noticeKey } from './agent-schedule-notices';
import { canRetry, formatTime, occurrenceLabel } from './agent-schedule-view';
import Icon from './WorkspaceIcon';
import styles from './AgentScheduleManager.module.css';

type Props = {
  schedule: AgentSchedule;
  item: AgentScheduleOccurrence;
  busy: boolean;
  onRetry: (runId: string) => void;
};

function Guidance({ runId, question }: { runId: string; question: AgentAssistantRunInputRequest }) {
  const { refresh } = useScheduleInbox();
  const [answer, setAnswer] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function submit(id: string, questionId: string, text: string) {
    await sendAssistantRunGuidance(id, questionId, text);
    await refresh();
  }
  if (question.planProposal) return <AgentPlanProposalMessage request={question} runId={runId} onSubmitGuidance={submit} />;
  return <form className={styles.guidance} onSubmit={async (event) => {
    event.preventDefault();
    if (!answer.trim() || pending) return;
    setPending(true);
    setError('');
    try { await submit(runId, question.questionId, answer.trim()); }
    catch (reason) {
      setPending(false);
      setError(reason instanceof Error ? reason.message : '补充信息提交失败。');
    }
  }}>
    <label>{question.prompt}<textarea value={answer} rows={3} maxLength={20000} required
      onChange={(event) => setAnswer(event.target.value)} placeholder={question.placeholder || '补充信息以继续本次运行'} /></label>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <button className={styles.primary} type="submit" disabled={pending || !answer.trim()}>{pending ? '正在提交…' : '提交并继续'}</button>
  </form>;
}

function Delivery({ result, notify }: { result: Record<string, unknown>; notify: (value: string) => void }) {
  const search = result.webSearch;
  const links = search && typeof search === 'object' && 'sourceLinks' in search && Array.isArray(search.sourceLinks)
    ? agentSearchSourceLinks(search.sourceLinks) : [];
  const files = useMemo(() => agentGeneratedChatFiles(result.files, createClientUuid)
    .filter((file) => !file.downloadUrl || /^\/api\/(?:artifacts\/|storage\/(?:file|video|audio)\?)/u.test(file.downloadUrl)), [result]);
  const images = Array.isArray(result.images) ? result.images.flatMap((image: unknown) => {
    if (!image || typeof image !== 'object' || !('url' in image) || typeof image.url !== 'string') return [];
    return image.url.startsWith('/api/storage/file?') ? [image.url] : [];
  }) : [];
  return <>
    {images.length > 0 && <div className={styles.images}>{images.map((url, index) =>
      <a href={url} key={index} target="_blank" rel="noopener noreferrer"><img src={url} loading="lazy" alt={`生成图片 ${index + 1}`} /></a>)}</div>}
    {files.length > 0 && <div className={styles.actions}>{files.map((file) => <button key={file.id} className={styles.button}
      type="button" onClick={() => void downloadChatFile(file).catch(() => notify('文件下载失败，可能已过期。'))}>
      <Icon name="download" size={15} />{file.name}
    </button>)}</div>}
    {links.length > 0 && <details className={styles.sources}>
      <summary>搜索来源（{links.length}）</summary>
      {links.map(({ title, url }) => <a key={url} href={url} rel="noopener noreferrer" target="_blank">
        {title} <small>{new URL(url).hostname}</small> <Icon name="upRight" size={13} />
      </a>)}
    </details>}
  </>;
}

export default function AgentScheduleResult({ schedule, item, busy, onRetry }: Props) {
  const { notices, dismiss, refresh } = useScheduleInbox();
  const [reply, setReply] = useState<AgentAssistantRunReply>();
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [note, setNote] = useState('');
  const { runId, state, hasDetail, detailUpdatedAt } = item;
  const needDetail = !!runId && !!hasDetail;
  const loading = needDetail && !reply && !loadError;
  const key = noticeKey(schedule.id, item);
  const unread = notices.some((notice) => notice.key === key);

  useEffect(() => {
    if (!needDetail) return;
    const controller = new AbortController();
    setLoadError(false);
    const url = `/api/agent/schedules/${encodeURIComponent(schedule.id)}?${new URLSearchParams({ runId })}`;
    void fetch(url, { cache: 'no-store', signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error();
      const detail: AgentAssistantRunReply = await response.json();
      if (detail.run.runId !== runId) throw new Error();
      if (!controller.signal.aborted) setReply(detail);
    }).catch(() => { if (!controller.signal.aborted) setLoadError(true); });
    return () => controller.abort();
  }, [schedule.id, needDetail, runId, state, detailUpdatedAt, attempt]);

  useEffect(() => {
    if (!unread || loading || loadError) return;
    const mark = () => { if (!document.hidden) dismiss(key); };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [key, unread, dismiss, loading, loadError]);

  const text = reply ? scheduleResultText(reply) : item.resultText;
  const usage = reply?.run.modelUsage;
  const approval = state === 'waiting_for_approval' && reply?.run.state === state && readStoredApproval(reply.result?.approval);
  const question = state === 'waiting_for_input' && reply?.run.state === state && reply.run.inputRequest;
  return <article aria-label="运行结果" className={styles.reader}>
    <div className={styles.row}>
      <div className={styles.meta}>
        <strong data-state={state}>{occurrenceLabel(item)}</strong>
        <time dateTime={item.scheduledFor}>{formatTime(item.scheduledFor, schedule.timeZone)}</time>
        {item.retryOfRunId ? '重跑' : item.manual ? '试跑' : ''}
      </div>
      <div className={styles.actions}>
        {text && !loading && <button type="button" className={styles.quiet} onClick={async () => {
          try { await navigator.clipboard.writeText(text); setNote('已复制'); }
          catch { setNote('复制失败，请手动选择正文。'); }
        }}><Icon name="copy" size={15} />{loadError ? '复制摘要' : '复制正文'}</button>}
        {canRetry(schedule, item) && runId && <button type="button" className={styles.button} disabled={busy}
          onClick={() => onRetry(runId)}><Icon name="retry" size={15} />重跑</button>}
      </div>
    </div>
    {note && <div className={styles.meta} role="status">{note}</div>}
    {item.note && <p>{item.note}</p>}
    {item.error && <p className={styles.error}>{item.error}</p>}
    {loading && <p className={styles.meta} role="status">正在加载完整结果…</p>}
    {loadError && <div className={styles.error} role="alert">完整结果读取失败，当前仅显示摘要。
      <button type="button" className={styles.button} onClick={() => setAttempt(attempt + 1)}>重新加载</button>
    </div>}
    {text && !loading && <AssistantMarkdown content={text} Icon={Icon} onNotify={setNote} />}
    {!text && !loading && !item.note && !item.error && !approval && !question && !loadError && <p className={styles.meta}>
      {state === 'running' || state === 'starting' ? '智能体正在执行，结果会自动更新。' : state === 'unavailable' ? '无法读取这次运行，请稍后刷新。' : '本次运行暂无文字结果。'}
    </p>}
    {question && runId && <Guidance key={question.questionId} question={question} runId={runId} />}
    {approval && <AgentApprovalCard key={approval.id} approval={approval} onResolved={(outcome) => { setNote(outcome.message); void refresh(); }} />}
    {reply?.result && <Delivery result={reply.result} notify={setNote} />}
    {runId && <details className={styles.receipt}>
      <summary>运行详情</summary>
      <p>运行编号 · {runId}</p>
      {usage && usage.totalTokenReports > 0 && <p>服务商上报 · {usage.totalTokens.toLocaleString()} tokens</p>}
      {usage && usage.reportedCostAttempts > 0 && <p>已上报费用 · {usage.providerReportedCostUsd} USD（可能不含全部请求）</p>}
    </details>}
  </article>;
}
