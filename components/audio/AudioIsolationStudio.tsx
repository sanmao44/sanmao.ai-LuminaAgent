'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import ModelPicker from '@/components/ModelPicker';
import CangyuanMediaUploadField from '@/components/cangyuan/CangyuanMediaUploadField';
import { supportedMiniMaxAudioIsolationModels } from '@/components/audio/model-options';
import type { PublicState, RegistryModel } from '@/lib/types';

type Props = {
  state: PublicState;
  onOpenModels?: () => void;
};

type IsolationPreview = {
  objectUrl: string;
  storageUrl?: string;
  modelName: string;
  extension: string;
  durationSeconds?: number;
  billingMinutes?: number;
};

type IsolationFailure = { error?: unknown };

function publicAudioUrl(value: string) {
  try {
    const url = new URL(value.trim());
    return ['http:', 'https:'].includes(url.protocol) && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function readNonNegativeHeader(headers: Headers, name: string) {
  const raw = headers.get(name);
  if (!raw) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

function readError(payload: IsolationFailure, fallback: string) {
  return typeof payload.error === 'string' && payload.error.trim() ? payload.error.trim() : fallback;
}

function modelDisplayName(model: RegistryModel | undefined) {
  return model?.displayName || model?.rawId || '请选择模型';
}

export default function AudioIsolationStudio({ state, onOpenModels }: Props) {
  const models = useMemo(() => supportedMiniMaxAudioIsolationModels(state), [state]);
  const [modelId, setModelId] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState<IsolationPreview | null>(null);
  const objectUrlRef = useRef('');
  const selectedModel = models.find((model) => model.id === modelId) || models[0];

  useEffect(() => () => {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
  }, []);

  function updateAudioUrl(value: string) {
    setAudioUrl(value);
    setError('');
    setNotice('');
    setPreview(null);
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    objectUrlRef.current = '';
  }

  async function submit() {
    const sourceUrl = audioUrl.trim();
    if (!selectedModel || busy || uploading) return;
    if (!publicAudioUrl(sourceUrl)) {
      setError('请上传音频，或填写可公开访问的 HTTP(S) 音频 URL。');
      setNotice('');
      return;
    }

    setBusy(true);
    setError('');
    setNotice('正在提取人声；处理时间会随音频长度变化。');
    setPreview(null);
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    objectUrlRef.current = '';
    try {
      const response = await fetch('/api/audio/isolation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelId: selectedModel.id, audioUrl: sourceUrl, source: 'workspace' }),
        cache: 'no-store',
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as IsolationFailure;
        throw new Error(readError(payload, `人声提取失败（${response.status}）`));
      }

      const blob = await response.blob();
      if (!blob.size) throw new Error('人声提取接口没有返回音频数据。');
      const objectUrl = URL.createObjectURL(blob);
      objectUrlRef.current = objectUrl;
      let modelName = response.headers.get('X-Audio-Model') || modelDisplayName(selectedModel);
      try { modelName = decodeURIComponent(modelName); } catch { /* Keep the returned label. */ }
      const extension = ['wav', 'm4a', 'mp3'].includes(response.headers.get('X-Audio-Extension') || '')
        ? response.headers.get('X-Audio-Extension')!
        : 'mp3';
      const storageUrl = response.headers.get('X-Audio-Url') || undefined;
      const durationSeconds = readNonNegativeHeader(response.headers, 'X-Audio-Duration');
      const billingMinutes = readNonNegativeHeader(response.headers, 'X-Audio-Billing-Minutes');
      setPreview({ objectUrl, storageUrl, modelName, extension, durationSeconds, billingMinutes });
      const detail = [
        durationSeconds !== undefined ? `成片 ${durationSeconds} 秒` : '',
        billingMinutes !== undefined ? `计费 ${billingMinutes} 分钟` : '',
      ].filter(Boolean).join(' · ');
      let storageError = response.headers.get('X-Audio-Storage-Error') || '';
      try { storageError = decodeURIComponent(storageError); } catch { /* Keep the returned message. */ }
      if (storageError) {
        setError(storageError);
        setNotice('结果尚未存入媒体库，请先下载音频留存。');
      } else {
        setNotice(detail ? `人声提取完成 · ${detail}` : '人声提取完成。');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '人声提取失败。');
      setNotice('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="cangyuan-studio-layout">
      <section className="cangyuan-studio-form" aria-label="人声提取设置">
        <div className="cangyuan-form-heading">
          <div>
            <h2>人声提取</h2>
            <p>从混合音频中提取人声，完成后可试听或下载。</p>
          </div>
          <span className="cangyuan-capability-count">{models.length} 个模型</span>
        </div>

        {models.length > 0 ? (
          <>
            <span className="cangyuan-field-label">提取模型</span>
            <ModelPicker
              models={models}
              value={selectedModel?.id || 'auto'}
              onChange={(value) => { setModelId(value === 'auto' ? models[0]?.id || '' : value); setPreview(null); setError(''); setNotice(''); }}
              capability="audio-isolation"
              defaultProviderId={state.settings.defaultProviderId}
              defaultModelId={models[0]?.id}
              placeholder="选择模型"
              triggerLabelMode="model"
              className="cangyuan-model-picker"
              disabled={busy}
            />
            <CangyuanMediaUploadField
              fieldId="audio-isolation-source"
              kind="audio"
              label="待处理音频"
              value={audioUrl}
              onChange={updateAudioUrl}
              onUploadingChange={(_, value) => setUploading(value)}
              disabled={busy}
              note="支持 MP3、WAV、M4A、MP4，单文件最大 50 MiB。上传后使用临时公网链接处理。"
            />
            <small className="cangyuan-speech-note">该型号按成片分钟计费；失败不计费。填写的 URL 必须能直接公开访问。</small>
            <div className="cangyuan-submit-row">
              <span>{modelDisplayName(selectedModel)}</span>
              <button type="button" className="cangyuan-primary-button" disabled={busy || uploading || !selectedModel || !audioUrl.trim()} onClick={() => void submit()}>
                {uploading ? '正在上传素材…' : busy ? '正在提取…' : '开始人声提取'}
              </button>
            </div>
          </>
        ) : (
          <div className="cangyuan-empty-models">
            <p>没有可用的人声提取模型。</p>
            <span>请在模型库同步并启用沧元算力的 minimax-audio-voice-isolator。</span>
            {onOpenModels && <button type="button" onClick={onOpenModels}>打开模型库</button>}
          </div>
        )}
        {error && <p className="cangyuan-studio-notice error" role="alert">{error}</p>}
        {notice && <p className={`cangyuan-studio-notice ${error ? 'error' : 'info'}`} role="status">{notice}</p>}
      </section>

      <section className="cangyuan-studio-results" aria-label="人声提取结果">
        <div className="cangyuan-results-header">
          <div><h2>提取结果</h2><p>本次结果会同时写入音频生成记录。</p></div>
        </div>
        {preview ? (
          <div className="cangyuan-speech-result">
            <div className="cangyuan-result-heading"><b>已完成</b><span>{preview.modelName}</span></div>
            <audio controls preload="metadata" src={preview.objectUrl} />
            <div className="cangyuan-output-meta">
              <span>{preview.durationSeconds !== undefined ? `成片时长 ${preview.durationSeconds} 秒` : '人声提取音频'}</span>
              <span>{preview.billingMinutes !== undefined ? `计费 ${preview.billingMinutes} 分钟` : ''}</span>
            </div>
            <div className="cangyuan-submit-row">
              <a className="cangyuan-primary-button" href={preview.objectUrl} download={`human-voice.${preview.extension}`}>下载音频</a>
              {preview.storageUrl && <a className="cangyuan-link-button" href={preview.storageUrl} target="_blank" rel="noreferrer">打开媒体库文件</a>}
            </div>
          </div>
        ) : (
          <div className="cangyuan-task-empty"><strong>还没有提取结果</strong><span>上传一段音频并提交后，试听与下载会显示在这里。</span></div>
        )}
      </section>
    </div>
  );
}
