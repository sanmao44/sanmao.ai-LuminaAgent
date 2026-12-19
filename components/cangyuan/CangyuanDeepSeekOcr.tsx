'use client';

import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import SelectMenu from '@/components/SelectMenu';
import { CANGYUAN_DEEPSEEK_OCR_MAX_BYTES, type CangyuanOcrPurpose, type CangyuanOcrResult } from '@/packages/contracts/cangyuan-tools';
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock';
import styles from './CangyuanDeepSeekOcr.module.css';

const ACCEPTED_FILES = '.pdf,.doc,.docx,.ppt,.pptx,.png,.jpg,.jpeg,.webp,.gif,.bmp,.tif,.tiff';

type Props = { providerId: string };

export default function CangyuanDeepSeekOcr({ providerId }: Props) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [purpose, setPurpose] = useState<CangyuanOcrPurpose>('text_recognition');
  const [result, setResult] = useState<CangyuanOcrResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => setMounted(true), []);
  useBodyScrollLock(open);
  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        if (document.querySelector('.select-menu.open')) return;
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [busy, open]);

  function chooseFile(next: File | null) {
    setFile(next);
    setResult(null);
    setCopied(false);
    setError(next && next.size > CANGYUAN_DEEPSEEK_OCR_MAX_BYTES ? 'OCR 文件不能超过 100 MiB。' : null);
  }

  async function submit() {
    if (!file) {
      setError('请选择一个文件。');
      return;
    }
    if (file.size > CANGYUAN_DEEPSEEK_OCR_MAX_BYTES) {
      setError('OCR 文件不能超过 100 MiB。');
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);
    setCopied(false);
    try {
      const body = new FormData();
      body.set('providerId', providerId);
      body.set('purpose', purpose);
      body.set('file', file, file.name);
      const response = await fetch('/api/cangyuan/tools/ocr', { method: 'POST', body, cache: 'no-store' });
      const payload = await response.json() as { result?: CangyuanOcrResult; error?: string };
      if (!response.ok || !payload.result) throw new Error(payload.error || 'OCR 请求失败，请稍后重试。');
      setResult(payload.result);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'OCR 请求失败，请稍后重试。');
    } finally {
      setBusy(false);
    }
  }

  async function copyAll() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.pages.map((page) => page.text).join('\n\n'));
      setCopied(true);
    } catch {
      setError('无法访问剪贴板，请手动选择识别结果复制。');
    }
  }

  return (
    <>
      <button ref={triggerRef} type="button" className={styles.trigger} onClick={() => setOpen(true)}>
        文档 OCR
      </button>
      {mounted && open && createPortal(
        <div className={styles.backdrop} onMouseDown={(event) => { if (!busy && event.target === event.currentTarget) setOpen(false); }}>
          <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="cangyuan-ocr-title">
            <header className={styles.header}>
              <div>
                <h2 id="cangyuan-ocr-title">DeepSeek 文档与图片 OCR</h2>
                <p>将扫描件识别为文本，或保留标题、表格和公式等版面结构。</p>
              </div>
              <button type="button" className={styles.close} onClick={() => setOpen(false)} disabled={busy} aria-label="关闭 OCR">×</button>
            </header>
            <div className={styles.controls}>
              <label className={styles.upload}>
                <span>选择文件</span>
                <input type="file" accept={ACCEPTED_FILES} disabled={busy} onChange={(event) => chooseFile(event.target.files?.[0] || null)} />
                <small>{file ? `${file.name} · ${(file.size / (1024 * 1024)).toFixed(2)} MiB` : 'PDF、Word、PowerPoint、PNG、JPEG、WebP、GIF、BMP、TIFF；单文件最多 100 MiB'}</small>
              </label>
              <div className={styles.purpose}>
                <span>识别模式</span>
                <SelectMenu
                  value={purpose}
                  disabled={busy}
                  options={[
                    { value: 'text_recognition', label: '常规文本提取' },
                    { value: 'rich_layout_recognition', label: '保留版面结构' },
                  ]}
                  onChange={setPurpose}
                  ariaLabel="识别模式"
                  className={styles.purposeSelect}
                  menuClassName={styles.purposeMenu}
                  portalZIndex={10002}
                />
              </div>
            </div>
            <p className={styles.note}>按实际识别页数计费。提交前可在沧元算力价格目录查看当前费率；本操作会产生上游费用。</p>
            {error && <p className={styles.error} role="alert">{error}</p>}
            {result ? (
              <div className={styles.result}>
                <div className={styles.resultHead}>
                  <span>识别完成 · {result.page_count} 页</span>
                  <button type="button" onClick={() => void copyAll()}>{copied ? '已复制' : '复制全文'}</button>
                </div>
                {result.pages.map((page) => (
                  <article className={styles.page} key={page.index}>
                    <h3>第 {page.index + 1} 页</h3>
                    <pre>{page.text}</pre>
                  </article>
                ))}
              </div>
            ) : <div className={styles.empty}>选择文件和识别模式后开始 OCR。</div>}
            <footer className={styles.footer}>
              <span>工具端点：/v1/tools/ocr</span>
              <button type="button" className={styles.submit} disabled={busy || !file} onClick={() => void submit()}>{busy ? '正在识别…' : result ? '重新识别' : '开始识别'}</button>
            </footer>
          </section>
        </div>, document.body,
      )}
    </>
  );
}
