import { useState, type ComponentType } from 'react';
import type { ChatFile } from '@/lib/client-history';

type ChatFileItem = ChatFile & { sourceSize?: number };

type AgentChatFileListProps = {
  files: ChatFileItem[];
  Icon: ComponentType<{ name: string; size?: number }>;
  onDownload?: (file: ChatFileItem) => void;
  onPreview?: (file: ChatFileItem) => void;
  onRemove?: (file: ChatFileItem) => void;
  isPreviewable: (file: ChatFileItem) => boolean;
  fileTypeLabel: (file: ChatFileItem) => string;
  formatSize: (size?: number) => string;
  onSaveToProject?: (file: ChatFileItem) => Promise<string>;
  saveScopeKey?: string | null;
};

function isVideoFile(file: ChatFileItem) {
  const mimeType = String(file.mimeType || '').split(';', 1)[0].trim().toLowerCase();
  return mimeType.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name);
}

/** Chat attachment cards; file state, eligibility and operations remain page-owned. */
export default function AgentChatFileList({ files, Icon, onDownload, onPreview, onRemove, isPreviewable, fileTypeLabel, formatSize, onSaveToProject, saveScopeKey }: AgentChatFileListProps) {
  const [savingIds, setSavingIds] = useState<string[]>([]);
  const [savedFiles, setSavedFiles] = useState<Record<string, { scope: string; fileName: string }>>({});
  const scope = saveScopeKey || '';
  if (!files.length) return null;

  async function saveToProject(file: ChatFileItem) {
    if (!onSaveToProject || !file.artifactId || savingIds.includes(file.id)) return;
    setSavingIds((current) => current.includes(file.id) ? current : [...current, file.id]);
    try {
      const fileName = await onSaveToProject(file);
      setSavedFiles((current) => ({ ...current, [file.id]: { scope, fileName } }));
    } catch {
      // The owning page reports actionable transport errors to its existing toast.
    } finally {
      setSavingIds((current) => current.filter((id) => id !== file.id));
    }
  }
  return (
    <div className="message-files">
      {files.map((file) => (
        <article
          className={`message-file${isVideoFile(file) ? ' message-file-video' : ''}`}
          key={file.id}
          role={onPreview && isPreviewable(file) ? 'button' : undefined}
          tabIndex={onPreview && isPreviewable(file) ? 0 : undefined}
          onClick={onPreview && isPreviewable(file) ? () => onPreview(file) : undefined}
          onKeyDown={onPreview && isPreviewable(file) ? (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            onPreview(file);
          } : undefined}
        >
          <div className="message-file-icon"><Icon name={isVideoFile(file) ? 'video' : 'folder'} size={18} /></div>
          <div className="message-file-info">
            <strong title={file.name}>{file.name}</strong>
            <small>{fileTypeLabel(file)}{file.mimeType.replace(/;.*$/, '')} · {formatSize(file.sourceSize || file.size)}{file.projectSaved ? ` · 已存入项目：${file.projectFileName || file.name}` : file.projectSaveError ? ` · 未存入项目：${file.projectSaveError}` : ''}</small>
          </div>
          <div className="message-file-actions">
            {onPreview && isPreviewable(file) ? <button type="button" className="message-file-preview" onClick={(event) => { event.stopPropagation(); onPreview(file); }} title={isVideoFile(file) ? '播放视频' : '预览文件'}><Icon name={isVideoFile(file) ? 'video' : 'preview'} size={14} />{isVideoFile(file) ? '播放预览' : '预览'}</button> : null}
            {onDownload && !file.sourceSize ? <button type="button" className="message-file-download" onClick={(event) => { event.stopPropagation(); onDownload(file); }} title="下载到本机"><Icon name="download" size={14} />{/\.zip$/i.test(file.name) ? '下载 ZIP' : '下载'}</button> : null}
            {onSaveToProject && file.artifactId && !file.projectSaved ? (() => {
              const saved = savedFiles[file.id]?.scope === scope ? savedFiles[file.id] : null;
              const isSaving = savingIds.includes(file.id);
              return <button type="button" className="message-file-project-save" disabled={isSaving || Boolean(saved)} onClick={(event) => { event.stopPropagation(); void saveToProject(file); }} title={saved ? `已保存为 ${saved.fileName}` : '保存到当前项目'} aria-label={saved ? `已保存到项目：${saved.fileName}` : `保存 ${file.name} 到当前项目`}>
                <Icon name="folder" size={14} />{isSaving ? '保存中…' : saved ? '已存入' : '存入项目'}
              </button>;
            })() : null}
          </div>
          {onRemove ? <button type="button" className="message-file-remove" onClick={(event) => { event.stopPropagation(); onRemove(file); }} title="移除文件"><Icon name="close" size={13} /></button> : null}
        </article>
      ))}
    </div>
  );
}
