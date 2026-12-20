'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './RuntimeNetworkModeControl.module.css';

type NetworkMode = 'local' | 'lan';
type RestartState = 'starting' | 'stopping' | 'building' | 'rolling-back' | 'completed' | 'failed' | 'failed-rolled-back';
type RuntimeStatus = {
  networkMode?: NetworkMode;
  port?: number;
  activeRequests?: number;
  lanUrls?: string[];
  canSwitchNetworkMode?: boolean;
  restartStatus?: { operationId?: string; targetMode?: NetworkMode; state?: RestartState; error?: string } | null;
};

const activeStates = new Set<RestartState>(['starting', 'stopping', 'building', 'rolling-back']);
const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

export default function RuntimeNetworkModeControl({ compact = false }: { compact?: boolean }) {
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [operationId, setOperationId] = useState('');
  const [targetMode, setTargetMode] = useState<NetworkMode | null>(null);
  const [password, setPassword] = useState('');
  const [passwordFormOpen, setPasswordFormOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const handledOperation = useRef('');

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/runtime', { cache: 'no-store' });
      if (!response.ok) return;
      const next = await response.json() as RuntimeStatus;
      setStatus(next);
      const restart = next.restartStatus;
      if (!operationId || restart?.operationId !== operationId || handledOperation.current === operationId) return;
      if (restart.state === 'completed') {
        handledOperation.current = operationId;
        setBusy(false);
        setPassword('');
        setPasswordFormOpen(false);
        setMessage(next.networkMode === 'lan' ? '局域网已开启，同一网络的设备现在可以访问。' : '局域网已关闭，现在只允许本机访问。');
        if (next.networkMode === 'local' && !loopbackHosts.has(window.location.hostname)) {
          const url = new URL(window.location.href);
          url.hostname = '127.0.0.1';
          url.port = String(next.port || status?.port || 3210);
          window.location.replace(url.toString());
        }
      } else if (restart.state === 'failed' || restart.state === 'failed-rolled-back') {
        handledOperation.current = operationId;
        setBusy(false);
        setMessage(restart.state === 'failed-rolled-back'
          ? `切换失败，服务已恢复原模式。${restart.error ? ` ${restart.error}` : ''}`
          : restart.error || '网络模式切换失败，请查看启动日志。');
      }
    } catch {
      // 服务会在网络模式切换时短暂离线；保留状态并等它重新上线。
    }
  }, [operationId, status?.port]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1_500);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const startSwitch = async (mode: NetworkMode, force = false) => {
    if (mode === 'lan' && password.trim().length < 8) {
      setMessage('管理员密码至少需要 8 位。');
      return;
    }
    setBusy(true);
    setMessage(mode === 'lan' ? '正在开启局域网访问并重启服务…' : '正在关闭局域网访问并重启服务…');
    try {
      const response = await fetch('/api/runtime', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: mode === 'lan' ? 'switch-lan' : 'switch-local', ...(mode === 'lan' ? { lanPassword: password.trim() } : {}), ...(force ? { force: true } : {}) }),
        cache: 'no-store',
      });
      const result = await response.json().catch(() => ({})) as { operationId?: string; error?: string; requiresConfirmation?: boolean };
      if (response.status === 409 && result.requiresConfirmation) {
        const confirmed = window.confirm(`${result.error || '当前有任务正在执行'}。\n\n切换网络模式会中断这些任务，是否继续？`);
        if (confirmed) return void startSwitch(mode, true);
        setBusy(false);
        setMessage('已取消切换，当前任务会继续运行。');
        return;
      }
      if (!response.ok) {
        setBusy(false);
        setMessage(result.error || '网络模式切换请求失败。');
        return;
      }
      handledOperation.current = '';
      setOperationId(result.operationId || '');
      setTargetMode(mode);
      setMessage(mode === 'lan' ? '正在准备局域网服务…' : '正在切回本机访问…');
    } catch (error) {
      setBusy(false);
      setMessage(error instanceof Error ? error.message : '网络模式切换请求失败。');
    }
  };

  const lan = status?.networkMode === 'lan';
  const restartState = status?.restartStatus?.state;
  const switching = busy || Boolean(restartState && activeStates.has(restartState));
  const lanUrls = status?.lanUrls || [];
  const canSwitch = status?.canSwitchNetworkMode === true;

  return (
    <section className={`${styles.card} ${compact ? styles.compact : ''}`} aria-live="polite">
      <div className={styles.heading}>
        <div>
          <span className={styles.eyebrow}>网络访问</span>
          <h3>局域网共享</h3>
        </div>
        <span className={`${styles.badge} ${lan ? styles.enabled : styles.local}`}>
          {lan ? '已开启' : status ? '仅本机' : '读取中'}
        </span>
      </div>
      <p className={styles.description}>
        {lan
          ? '同一 Wi‑Fi 或有线网络内的设备可以访问 SANMAO.AI。关闭后，其他设备将立即断开。'
          : '默认只允许这台电脑访问。开启后，同一网络内的设备也能访问，并需要管理员密码登录。'}
      </p>
      {lan && lanUrls.length > 0 ? (
        <div className={styles.addresses} aria-label="局域网访问地址">
          {lanUrls.map((url) => <a key={url} href={url} target="_blank" rel="noreferrer">{url}</a>)}
        </div>
      ) : null}
      {lan && lanUrls.length === 0 ? <p className={styles.addressHint}>未检测到私有局域网地址，请确认电脑已连接 Wi‑Fi 或网线。</p> : null}
      {status?.canSwitchNetworkMode === false ? (
        <p className={styles.addressHint}>网络模式只能在运行 SANMAO.AI 的 Windows 电脑本机切换。</p>
      ) : passwordFormOpen ? (
        <form className={styles.passwordForm} onSubmit={(event) => { event.preventDefault(); void startSwitch('lan'); }}>
          <label htmlFor="runtime-lan-password">管理员密码（至少 8 位）</label>
          <input
            id="runtime-lan-password"
            type="password"
            autoComplete="new-password"
            minLength={8}
            maxLength={256}
            value={password}
            onChange={(event) => setPassword(event.currentTarget.value)}
            disabled={switching}
            required
          />
          <div className={styles.actions}>
            <button type="submit" disabled={switching || password.trim().length < 8}>{switching ? '正在开启…' : '确认并开启'}</button>
            <button type="button" className={styles.secondary} disabled={switching} onClick={() => { setPasswordFormOpen(false); setPassword(''); setMessage(''); }}>取消</button>
          </div>
          <small>密码会加密保存在这台电脑上；设备首次访问时需要输入此密码。</small>
        </form>
      ) : (
        <div className={styles.actions}>
          {lan ? (
            <button type="button" className={styles.secondary} disabled={switching || !canSwitch} onClick={() => void startSwitch('local')}>
              {switching ? '正在切换…' : '关闭局域网共享'}
            </button>
          ) : (
            <button type="button" disabled={switching || !canSwitch} onClick={() => { setPasswordFormOpen(true); setMessage(''); }}>
              {switching ? '正在切换…' : '开启局域网共享'}
            </button>
          )}
        </div>
      )}
      {message ? <p className={`${styles.message} ${restartState === 'failed' || restartState === 'failed-rolled-back' ? styles.error : ''}`} role="status">{message}</p> : null}
      {targetMode && switching ? <div className={styles.progress} role="progressbar" aria-label="正在切换网络模式"><span /></div> : null}
    </section>
  );
}
