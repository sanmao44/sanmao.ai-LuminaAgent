'use client';

import WorkspaceIcon from '@/components/WorkspaceIcon';
import { useEffect, useState } from 'react';
import type { VideoTask } from '@/lib/video-task-store';
import { videoTaskErrorPresentation, videoTaskOutputUrl, videoTaskStatus } from '@/lib/video-task-output';
import CreativeReviewPanel from './CreativeReviewPanel';

type Props = {
  task: VideoTask;
  onNotify: (message: string) => void;
  onDelete: () => void | Promise<void>;
  onRestore?: () => void | Promise<void>;
  onSaveLocally?: () => void | Promise<void>;
  onCancel?: () => void | Promise<void>;
  onRetry?: () => void | Promise<void>;
};

function statusLabel(status: VideoTask['status']) {
  return status === 'done' ? '已完成' : status === 'failed' ? '失败' : status === 'cancelled' ? '已取消' : status === 'running' ? '生成中' : '排队中';
}

function operationLabel(operation: VideoTask['operation']) {
  return operation === 'edit' ? '视频编辑' : operation === 'extend' ? '视频扩展' : '视频生成';
}

function inputModeLabel(input: VideoTask['input']) {
  if (!input) return '参数未保存';
  if (input.referenceVideo || input.referenceVideos?.length) return '参考视频';
  if (input.firstFrame && input.lastFrame) return '首尾帧';
  if (input.firstFrame) return '首帧';
  if (input.referenceImages?.length) return `参考图 ${input.referenceImages.length} 张`;
  return '纯文本';
}

function durationLabel(input: VideoTask['input']) {
  if (!input) return '默认';
  if (Number(input.numFrames) > 0 && Number(input.frameRate) > 0) {
    return `约 ${(Number(input.numFrames) / Number(input.frameRate)).toFixed(1)} 秒 · ${input.numFrames} 帧 / ${input.frameRate} FPS`;
  }
  return input.seconds ? `${input.seconds} 秒` : '默认时长';
}

export default function VideoRecordCard({ task, onNotify, onDelete, onRestore, onSaveLocally, onCancel, onRetry }: Props) {
  const [parametersOpen, setParametersOpen] = useState(false);
  const url = videoTaskOutputUrl(task);
  const status = videoTaskStatus(task);
  const canDelete = status === 'done' || status === 'failed' || status === 'cancelled';
  const canRestore = status === 'done' || status === 'failed' || status === 'cancelled';
  const canCancel = status === 'pending' || status === 'running';
  const canRetry = status === 'failed' || status === 'cancelled';
  const input = task.input;
  const errorPresentation = videoTaskErrorPresentation(task.error, {
    localArchiveFailed: status === 'done',
    isTracking: status === 'pending' || status === 'running',
  });

  useEffect(() => {
    if (!parametersOpen) return;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    const previousBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setParametersOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.documentElement.style.overflow = previousHtmlOverflow;
      document.body.style.overflow = previousBodyOverflow;
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [parametersOpen]);

  const handleDelete = () => {
    if (!canDelete) {
      onNotify('视频正在生成，先取消任务再删除');
      return;
    }
    void onDelete();
  };
  return <article className={`creative-video-card ${status}`}>
    <div className="creative-video-preview">
      {url ? <video src={url} controls playsInline preload="metadata" /> : <div className="creative-video-placeholder"><span><WorkspaceIcon name="video" size={24} /></span><small>{status === 'failed' ? '视频生成失败' : status === 'cancelled' ? '已取消生成' : status === 'done' ? task.error ? '等待本地保存' : '视频已完成' : '视频生成中'}</small></div>}
      <span className="creative-media-badge">视频</span>
    </div>
    <div className="creative-video-body">
      <div className="creative-video-meta"><span className={`creative-status-pill ${status}`}>{statusLabel(status)}</span><time>{new Date(task.createdAt).toLocaleString('zh-CN', { hour12: false })}</time></div>
      <strong>{task.input?.prompt || '未命名视频任务'}</strong>
      <small>{operationLabel(task.operation)} · {task.modelName || '自动选择模型'}{typeof task.costUsd === 'number' ? ` · $${task.costUsd.toFixed(4)}` : ''}</small>
      {errorPresentation && <p className="creative-video-error">{errorPresentation.summary}</p>}
      <div className="creative-video-actions">
        <button type="button" className="creative-video-view-parameters" onClick={() => setParametersOpen(true)} title="查看这条任务的生成参数" aria-label="查看这条任务的生成参数"><span className="creative-action-icon" aria-hidden="true"><WorkspaceIcon name="adjust" size={15} /></span><span>查看参数</span></button>
        {canRestore && onRestore && <button type="button" className="creative-video-restore" onClick={() => void onRestore()} title="恢复这条任务的生成参数" aria-label="恢复这条任务的生成参数"><span className="creative-action-icon" aria-hidden="true"><WorkspaceIcon name="undo" size={15} /></span><span>恢复参数</span></button>}
        {canCancel && onCancel && <button type="button" className="creative-video-cancel" onClick={() => void onCancel()} title="停止跟踪这条任务" aria-label="停止跟踪这条任务"><span className="creative-action-icon" aria-hidden="true"><WorkspaceIcon name="stop" size={15} /></span><span>停止跟踪</span></button>}
        {canRetry && onRetry && <button type="button" className="creative-video-retry" onClick={() => void onRetry()} title="按原参数重新提交一条任务" aria-label="按原参数重新提交一条任务"><span className="creative-action-icon" aria-hidden="true"><WorkspaceIcon name="retry" size={15} /></span><span>重试</span></button>}
        {url && <a className="creative-video-download" href={url} download target="_blank" rel="noreferrer" title="下载已保存的视频" aria-label="下载已保存的视频"><span className="creative-action-icon" aria-hidden="true"><WorkspaceIcon name="download" size={15} /></span></a>}
        {task.error && task.remoteVideoUrls?.length && onSaveLocally && <button type="button" className="creative-video-save" onClick={() => void onSaveLocally()} title="再次保存本地视频" aria-label="再次保存本地视频"><span className="creative-action-icon" aria-hidden="true"><WorkspaceIcon name="retry" size={15} /></span><span>再次保存</span></button>}
        <button type="button" className="creative-video-delete" onClick={handleDelete} title={canDelete ? '删除视频任务' : '先生成结束或取消任务再删除'} aria-label="删除视频任务"><span className="creative-action-icon" aria-hidden="true"><WorkspaceIcon name="trash" size={15} /></span><span>删除</span></button>
      </div>
    </div>
    {parametersOpen && <div className="video-task-dialog creative-video-parameters-dialog" role="dialog" aria-modal="true" aria-label="视频参数" onClick={() => setParametersOpen(false)}><div className="video-task-dialog-inner" onClick={(event) => event.stopPropagation()}><div className="video-task-dialog-head"><div><span>视频参数</span><strong>{statusLabel(status)}</strong></div><button type="button" className="video-media-dialog-close" aria-label="关闭视频参数" onClick={() => setParametersOpen(false)}><WorkspaceIcon name="close" size={18} /></button></div><div className="video-task-dialog-content"><label>提示词<pre>{input?.prompt || '未命名视频任务'}</pre></label><div className="video-task-dialog-meta creative-video-parameter-grid"><span>模型<b>{task.modelName || '自动选择模型'}</b></span><span>操作<b>{operationLabel(task.operation)}</b></span><span>输入方式<b>{inputModeLabel(input)}</b></span><span>时长<b>{durationLabel(input)}</b></span><span>比例<b>{input?.aspectRatio || 'Auto'}</b></span><span>分辨率<b>{input?.resolution || input?.videoSize || '默认清晰度'}</b></span><span>参考素材<b>{inputModeLabel(input)}</b></span>{input?.width && input?.height && <span>尺寸<b>{input.width} × {input.height}</b></span>}</div><CreativeReviewPanel reports={task.creativeReview} />{errorPresentation && <div className="video-task-error-detail"><p className="creative-video-error">{errorPresentation.summary}</p><details><summary>查看技术详情</summary><pre>{errorPresentation.detail}</pre></details></div>}</div></div></div>}
  </article>;
}
