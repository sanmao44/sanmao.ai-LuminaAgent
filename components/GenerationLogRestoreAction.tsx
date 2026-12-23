'use client';

import { useEffect, useRef, useState } from 'react';
import type { GenerationLog } from '@/lib/generation-log';
import type { VideoTask } from '@/lib/video-task-store';
import { generationLogMatchesTask, generationMediaKind } from '@/lib/generation-log-presentation';
import { getVideoTask } from '@/lib/video-task-client';

type Props = {
  log: GenerationLog;
  videoTasks: readonly VideoTask[];
  canRestoreImage: boolean;
  onAcceptedImageRecoveryComplete?: () => void;
  onRestoreImage: () => void;
  onRestoreVideo: (task: VideoTask) => void;
};

/** Transient restore interaction only; task state remains owned by the Worker. */
export default function GenerationLogRestoreAction({ log, videoTasks, canRestoreImage, onAcceptedImageRecoveryComplete, onRestoreImage, onRestoreVideo }: Props) {
  const isVideo = generationMediaKind(log) === 'video';
  const canRecoverAcceptedImage = !isVideo
    && (log.mode === 'generate' || log.mode === 'edit')
    && Boolean(log.providerTaskId && log.modelId)
    && (log.providerPlatform === '65535' || log.providerName?.trim() === '65535')
    && (log.status === 'pending' || log.errorCode === 'provider_result_unconfirmed');
  const requestRef = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => () => { requestRef.current?.abort(); }, []);

  if (!isVideo && !canRestoreImage && !canRecoverAcceptedImage) return null;

  async function restore() {
    if (!isVideo) return onRestoreImage();
    if (requestRef.current) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setBusy(true);
    setError('');
    try {
      const task = videoTasks.find((item) => generationLogMatchesTask(log, item))
        // Video logs are created with the local task ID. Provider IDs are not repository keys.
        ?? await getVideoTask(log.id, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!task) {
        setError('原视频任务记录已不存在，请复制提示词后到视频工作台重新设置参数。');
        return;
      }
      onRestoreVideo(task);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : '读取视频参数失败，请稍后重试。');
      }
    } finally {
      if (!controller.signal.aborted) {
        requestRef.current = null;
        setBusy(false);
      }
    }
  }

  async function recoverAcceptedImage() {
    if (!canRecoverAcceptedImage || requestRef.current) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/generation-logs/recover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ logId: log.id }),
        signal: controller.signal,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok && !result?.status) throw new Error(String(result?.error || result?.message || '查询服务商任务失败，请稍后重试。'));
      if (controller.signal.aborted) return;
      if (result?.status === 'pending' || result?.status === 'error') setError(String(result.message || '任务仍在处理中，请稍后再次查询。'));
      onAcceptedImageRecoveryComplete?.();
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '查询服务商任务失败，请稍后重试。');
    } finally {
      if (!controller.signal.aborted) {
        requestRef.current = null;
        setBusy(false);
      }
    }
  }
  return <div className="log-detail-actions">
    {error && <p className="log-restore-error" role="alert">{error}</p>}
    {(isVideo || canRestoreImage) && <button type="button" className="primary-action compact" disabled={busy} aria-busy={busy} onClick={() => void restore()}>
      {busy ? isVideo ? '正在读取视频参数…' : '正在恢复参数…' : isVideo ? '恢复到视频工作台' : '恢复基础参数'}
    </button>}
    {canRecoverAcceptedImage && <button type="button" className="primary-action compact" disabled={busy} aria-busy={busy} onClick={() => void recoverAcceptedImage()}>
      {busy ? '正在查询 65535 任务…' : '查询已接受任务结果'}
    </button>}
  </div>;
}
