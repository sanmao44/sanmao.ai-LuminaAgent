'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RuntimeRestartState, RuntimeRestartStatus, RuntimeServiceStatus } from '@/packages/contracts/runtime-service';
import RuntimeNetworkModeControl from './RuntimeNetworkModeControl';
import { formatRuntimeRestartElapsed, runtimeRestartProgressView, runtimeRestartSteps } from './runtime-restart-progress';

type RestartState = RuntimeRestartState;

type RuntimeStatus = Pick<RuntimeServiceStatus,
  'version' | 'buildId' | 'port' | 'networkMode' | 'sourceStale' | 'dependenciesChanged' | 'activeRequests' | 'draining'
> & { restartStatus?: RuntimeRestartStatus | null };

const restartInProgress = new Set<RestartState>(['starting', 'stopping', 'building', 'rolling-back']);

function reloadPage() {
  try {
    const url = new URL(window.location.href);
    // 本机服务重启后固定回到本地地址。
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) url.hostname = '127.0.0.1';
    url.searchParams.set('sanmao_reload', String(Date.now()));
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}

export default function RuntimeServiceControl() {
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [operationId, setOperationId] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const reloadScheduled = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/runtime', { cache: 'no-store' });
      if (!response.ok) throw new Error(`状态读取失败：${response.status}`);
      const next = await response.json() as RuntimeStatus;
      setStatus(next);
      const restart = next.restartStatus;
      if (!restart || !operationId || restart.operationId !== operationId) return;
      if (restart.state === 'completed' && !reloadScheduled.current) {
        reloadScheduled.current = true;
        setMessage('服务已重启，正在载入最新页面…');
        window.setTimeout(reloadPage, 700);
      } else if (restart.state === 'failed-rolled-back') {
        setBusy(false);
        setMessage(`新版本启动失败，已自动恢复旧服务：${restart.error || '请查看启动器日志'}`);
      } else if (restart.state === 'failed') {
        setBusy(false);
        setMessage(restart.error || '重启失败，请使用桌面启动器重试');
      }
    } catch {
      // The expected gap during a restart is that the old server is briefly
      // unreachable. Keep the card in a restart state and let the next poll
      // observe the new server.
    }
  }, [operationId]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const postAction = async (force: boolean) => {
    setBusy(true);
    setMessage(force ? '正在强制准备新版本构建…' : '正在准备新版本构建，当前服务仍可使用…');
    try {
      const response = await fetch('/api/runtime', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restart', ...(force ? { force: true } : {}) }),
        cache: 'no-store',
      });
      const result = await response.json().catch(() => ({})) as { operationId?: string; error?: string; requiresConfirmation?: boolean; requiresFormalUpdate?: boolean };
      if (response.status === 409 && result.requiresConfirmation) {
        const confirmed = window.confirm(`${result.error || '当前有任务正在执行'}。\n\n强制重启会中断这些任务，是否继续？`);
        if (confirmed) return void postAction(true);
        setBusy(false);
        setMessage('已取消重启，当前任务会继续运行。');
        return;
      }
      if (!response.ok) {
        setBusy(false);
        setMessage(result.requiresFormalUpdate ? '检测到依赖文件变化，请使用“正式更新”流程。' : result.error || '重启请求失败');
        return;
      }
      setOperationId(result.operationId || '');
      setMessage('新版本正在构建，当前服务仍可使用…');
    } catch (error) {
      setBusy(false);
      setMessage(error instanceof Error ? error.message : '重启请求失败');
    }
  };

  const restart = status?.restartStatus?.state;
  const inProgress = busy || Boolean(restart && restartInProgress.has(restart));
  const activeRestart = status?.restartStatus && (!operationId || status.restartStatus.operationId === operationId)
    ? status.restartStatus
    : null;
  const progressView = runtimeRestartProgressView(activeRestart, message);
  const elapsed = formatRuntimeRestartElapsed(activeRestart?.startedAt, now);
  const lan = status?.networkMode === 'lan';
  const dependencyWarning = status?.dependenciesChanged === true;

  useEffect(() => {
    if (!inProgress) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [inProgress]);

  return (
    <>
    <RuntimeNetworkModeControl />
    <section className="runtime-service-card settings-card surface" aria-live="polite">
      <div className="settings-card-head">
        <div>
          <span>本地服务</span>
          <h2>服务运行与重启</h2>
        </div>
        <span className={`runtime-status-badge ${inProgress ? 'working' : status ? 'ready' : 'pending'}`}>
          {inProgress ? '重启中' : status ? '运行中' : '读取中…'}
        </span>
      </div>
      <p className="settings-card-note">关闭网页不会关闭后台服务。代码修改后，可从这里安全重启并载入最新构建。</p>
      <div className="runtime-service-overview">
        <p>活动任务 <b className={status?.activeRequests ? 'warning' : ''}>{status?.activeRequests ?? '—'}</b></p>
        <span>{status ? lan ? '局域网访问' : '仅本机访问' : '正在读取连接状态'}</span>
      </div>
      <details className="runtime-service-diagnostics">
        <summary>服务详情 <span>版本、端口与构建信息</span></summary>
        <div className="runtime-service-details">
          <span>版本 <b>{status?.version || '读取中…'}</b></span>
          <span>端口 <b>{status?.port || '—'}</b></span>
          <span>构建 <b>{status?.buildId ? status.buildId.slice(0, 10) : '未就绪'}</b></span>
        </div>
      </details>
      {dependencyWarning ? <div className="runtime-service-hint warning">检测到依赖文件发生变化，请使用正式更新流程，不要用普通重启。</div> : null}
      {status?.sourceStale && !dependencyWarning ? <div className="runtime-service-hint warning">检测到源码尚未构建，点击重启后会重新构建。</div> : null}
      {inProgress ? (
        <div className="runtime-service-progress" aria-live="polite">
          <div className="runtime-service-progress-label">
            <span>{progressView.message}</span>
          </div>
          {elapsed || progressView.percent !== null ? (
            <div className="runtime-service-progress-meta">
              {elapsed ? <span>已用 {elapsed}</span> : <span />}
              {progressView.percent !== null ? <b>约 {progressView.percent}%</b> : null}
            </div>
          ) : null}
          {progressView.percent !== null ? (
            <div className="runtime-service-progress-track" role="progressbar" aria-label="重启与载入代码估算进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressView.percent}>
              <span style={{ width: `${progressView.percent}%` }} />
            </div>
          ) : null}
          {progressView.showSteps ? (
            <ol className="runtime-service-steps" aria-label="重启步骤">
              {runtimeRestartSteps.map((step, index) => (
                <li key={step} className={index < progressView.activeStep ? 'complete' : index === progressView.activeStep ? 'current' : ''} aria-current={index === progressView.activeStep ? 'step' : undefined}>
                  {step}
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : message ? (
        <div className={`runtime-service-message ${restart === 'failed' || restart === 'failed-rolled-back' ? 'error' : ''}`}>{message}</div>
      ) : null}
      <button type="button" className="secondary-action runtime-restart-button" disabled={lan || dependencyWarning || inProgress} onClick={() => void postAction(false)}>
        {lan ? '请先关闭局域网共享，再重启代码' : inProgress ? '正在重启…' : '重启并载入最新代码'}
      </button>
    </section>
    </>
  );
}
