'use client';

import { useEffect, useState } from 'react';
import styles from './ImageStorageSettings.module.css';

type ImageStorageSettingsProps = {
  path: string;
  savedPath: string;
  legacyStorage: boolean;
  busy: boolean;
  directoryName: string;
  onPathChange: (value: string) => void;
  onSave: (value: string) => Promise<void>;
  onOpen: () => Promise<void>;
  onPickDirectory: () => Promise<string | null>;
  onChooseDirectory: () => Promise<void>;
  onClearDirectory: () => Promise<void>;
};

export default function ImageStorageSettings({
  path, savedPath, legacyStorage, busy, directoryName, onPathChange, onSave, onOpen, onPickDirectory,
  onChooseDirectory, onClearDirectory,
}: ImageStorageSettingsProps) {
  const [canChooseDirectory, setCanChooseDirectory] = useState<boolean | null>(null);
  const [opening, setOpening] = useState(false);
  const [pickingDirectory, setPickingDirectory] = useState(false);
  const [directoryBusy, setDirectoryBusy] = useState(false);
  const changed = path.trim() !== savedPath.trim();

  useEffect(() => {
    setCanChooseDirectory(window.isSecureContext && 'showDirectoryPicker' in window);
  }, []);

  async function openDirectory() {
    setOpening(true);
    try { await onOpen(); } finally { setOpening(false); }
  }

  async function chooseStorageDirectory() {
    setPickingDirectory(true);
    try {
      const selectedPath = await onPickDirectory();
      if (selectedPath) onPathChange(selectedPath);
    } finally { setPickingDirectory(false); }
  }

  async function updateExtraSave(clear: boolean) {
    setDirectoryBusy(true);
    try {
      if (clear) await onClearDirectory();
      else await onChooseDirectory();
    } finally { setDirectoryBusy(false); }
  }

  return (
    <section className={`${styles.panel} settings-card surface`} aria-label="媒体库存储">
      <div className={styles.heading}>
        <h2>应用媒体库</h2>
        <span className={styles.badge}>应用所在电脑</span>
      </div>
      <p className={styles.note}>图片、视频和音频会自动保存到媒体库的对应文件夹。修改根目录后需保存，已有文件不会搬移。</p>
      <label className={styles.field}>
        <span>媒体库根目录</span>
        <input
          value={path}
          onChange={event => onPathChange(event.target.value)}
          placeholder="留空使用默认媒体库，或填写完整目录路径"
          disabled={busy}
          spellCheck={false}
        />
      </label>
      <p className={styles.saved} role="status">
        {changed ? '有未保存的修改。打开目录仍使用已保存的位置。' : legacyStorage ? '当前沿用旧版分类目录；保存根目录后，新媒体将统一分类保存。旧文件不会搬移，并继续按历史位置读取。' : savedPath.trim() ? `媒体库根目录：${savedPath}` : '当前使用默认媒体库根目录。'}
      </p>
      <div className={styles.actions}>
        <button type="button" className="ghost-button" disabled={busy || pickingDirectory} onClick={() => void chooseStorageDirectory()}>{pickingDirectory ? '选择中…' : '选择目录'}</button>
        <button type="button" className="primary-small" disabled={busy || !changed} onClick={() => void onSave(path)}>
          {busy ? '保存中…' : legacyStorage ? '统一并保存' : '保存媒体库'}
        </button>
        <button type="button" className="ghost-button" disabled={busy || (!path.trim() && !savedPath.trim())} onClick={() => void onSave('')}>恢复默认</button>
        <button type="button" className="ghost-button" disabled={busy || opening} onClick={() => void openDirectory()}>{opening ? '打开中…' : legacyStorage ? '打开当前图片目录' : '打开媒体库目录'}</button>
      </div>
      <details className={styles.details}>
        <summary>默认目录、分类与历史文件</summary>
        <p>默认媒体库位于用户目录下的 .sanmao-ai/media，自动分为 images、videos、audio 文件夹；SANMAO_MEDIA_ROOT 可覆盖根目录。相对路径以应用运行目录为基准，建议填写完整路径。</p>
        <p>旧版图片和视频目录继续用于读取历史文件；更改媒体库根目录不会搬动已有文件。旧版 SANMAO_IMAGE_STORAGE_PATH、SANMAO_VIDEO_STORAGE_PATH 与 SANMAO_AUDIO_STORAGE_PATH 仅在尚未设置统一根目录时生效。</p>
        <p>通过局域网访问时，此路径和“打开目录”作用于运行应用的电脑。</p>
      </details>

      <div className={styles.extra}>
        <div className={styles.heading}>
          <h3>浏览器额外保存图片</h3>
          <span className={styles.badge}>当前浏览器</span>
        </div>
        <p className={styles.note}>选择目录后，此浏览器会在生成图片时额外保存一份图片副本。该选择不会修改应用媒体库，也不会复制已有文件。授权失效时，请重新选择目录。</p>
        <p className={styles.saved}>{directoryName ? `已选择：${directoryName}` : '未启用额外保存'}</p>
        {directoryName && <p className={styles.note}>停止后不再开始新的复制，正在写入的图片会完成保存。</p>}
        <div className={styles.actions}>
          <button type="button" className="ghost-button" disabled={!canChooseDirectory || directoryBusy} onClick={() => void updateExtraSave(false)}>{directoryBusy ? '处理中…' : directoryName ? '更换额外保存目录' : '选择额外保存目录'}</button>
          {directoryName && <button type="button" className="ghost-button" disabled={directoryBusy} onClick={() => void updateExtraSave(true)}>停止额外保存</button>}
        </div>
        {canChooseDirectory === false && <p className={styles.note}>需要在支持目录授权的 Chrome 或 Edge 中，通过 localhost 或 HTTPS 使用。应用媒体库仍会正常保存。</p>}
      </div>
    </section>
  );
}
