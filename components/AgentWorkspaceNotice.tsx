'use client';

import type { WorkspaceSyncStatus } from '@/lib/workspace';
import { WorkspaceReauthButton } from './WorkspaceLogin';
import WorkspaceIcon from './WorkspaceIcon';
import styles from './AgentWorkspaceNotice.module.css';

type Feedback = { status: WorkspaceSyncStatus; checking: boolean };

export function agentWorkspaceFeedback(previous: Feedback, status: WorkspaceSyncStatus): Feedback {
  const checking = status === 'syncing' && Boolean(agentSendHold(previous));
  return { status, checking };
}

/** A sync conflict alone must not prevent a healthy host from accepting messages. */
export function agentSendHold({ status, checking }: Feedback) {
  if (checking) return '正在重新连接主机，请稍候。';
  if (status === 'offline') return '无法连接主机。草稿留在此页，连接后请手动发送。';
  if (status === 'unauthorized') return '登录已失效。草稿留在此页，登录后请手动发送。';
  return '';
}

export function AgentWorkspaceNotice({ feedback, onRetry }: { feedback: Feedback; onRetry: () => void }) {
  const { status, checking } = feedback;
  const message = agentSendHold(feedback) || (status === 'error' ? '工作区同步失败。请保留此页，系统会自动重试。'
    : status === 'conflict' ? '其他设备也修改了工作区。请暂停编辑，等待同步。' : '');
  if (!message) return null;
  return <div className={styles.notice} aria-label="工作区连接" role="group">
    <WorkspaceIcon name={checking ? 'rotate' : 'failed'} size={16} />
    <span role="status">{message}</span>
    {status === 'unauthorized' ? <WorkspaceReauthButton className={styles.action} onRetry={onRetry} />
      : !checking && <button type="button" className={styles.action} onClick={onRetry}>
        {status === 'offline' ? '重新连接' : '立即重试'}
      </button>}
  </div>;
}
