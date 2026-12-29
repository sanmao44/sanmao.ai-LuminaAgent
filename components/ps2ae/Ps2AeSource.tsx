'use client';

import { useEffect, useState, type ReactNode } from 'react';
import WorkspaceIcon from '@/components/WorkspaceIcon';
import { formatFileSize } from '@/lib/chat-file-preview';
import { readDesignPreview } from '@/lib/ps2ae/source-preview';
import { PS2AE_LIMIT } from '@/packages/contracts/ps2ae';
import type { usePs2AeStudio } from './usePs2AeStudio';
import styles from './source.module.css';

export function SourceChangeNotice({ studio }: { studio: ReturnType<typeof usePs2AeStudio> }) {
  const { change, dismissChange, confirmChange } = studio;
  if (!change) return null;
  return <div className={styles.change} role="status">
    <span>{change.message}</span>
    <button type="button" onClick={dismissChange}>{change.duplicate ? '知道了' : '保留当前稿'}</button>
    <button type="button" onClick={confirmChange}>{change.action}</button>
  </div>;
}

type Preview = { file: File; dimensions: string; url?: string };

/** Local picker only. The thumbnail is never used for layer edits or AE frame comparisons. */
export default function Ps2AeSource({ file, index = 0, sameName = false, children }: {
  file: File; index?: number; sameName?: boolean; children?: ReactNode;
}) {
  const [loaded, setLoaded] = useState<Preview>();
  const enabled = index < PS2AE_LIMIT.files;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let url: string | undefined;
    void readDesignPreview(file, controller.signal).then(info => {
      if (controller.signal.aborted || !info) return;
      if (info.thumbnail) url = URL.createObjectURL(info.thumbnail);
      setLoaded({ file, dimensions: `${info.width} × ${info.height} px`, url });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, enabled]);

  const preview = enabled && loaded?.file === file ? loaded : undefined;
  const image = preview?.url && <img src={preview.url} key={preview.url} alt="原稿缩略图"
    title="Photoshop 保存的缩略图，仅用于辨认原稿" draggable={false}
    onError={() => setLoaded(current => current === preview ? { ...preview, url: undefined } : current)} />;
  if (children) return <>
    {image ? <div className={styles.thumbnail}>{image}</div> : children}
    {preview && <div className={styles.dimensions}>{preview.dimensions}{image && ' · 原稿缩略图'}</div>}
  </>;
  const modified = sameName && file.lastModified ? new Date(file.lastModified).toLocaleString('zh-CN', { hour12: false }) : '';
  return <div className={styles.row}>
    {image || <WorkspaceIcon name="file" size={17} />}
    <div>
      <bdi>{file.name}</bdi>
      <small>{preview && preview.dimensions + ' · '}{formatFileSize(file.size)}</small>
      {modified && <small>修改于 {modified}</small>}
    </div>
  </div>;
}
