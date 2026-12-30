'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { lanEntries, lanEntryAddresses, type LanEntry } from './lan-share-entry';
import type { RuntimeNetworkMode, RuntimePresenceStatus, RuntimeRestartState, RuntimeRestartStatus, RuntimeServiceStatus } from '@/packages/contracts/runtime-service';
import { copyText } from '@/lib/client-copy-text';
import WorkspaceIcon from './WorkspaceIcon';
import { getRuntimeStatusPollIntervalMs } from './runtime-network-mode-polling';
import styles from './RuntimeNetworkModeControl.module.css';

type NetworkMode = RuntimeNetworkMode;
type RestartState = RuntimeRestartState;
type RuntimeStatus = RuntimeServiceStatus;

const activeStates = new Set<RestartState>(['starting', 'stopping', 'building', 'rolling-back']);
const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

function formatDuration(seconds: number) {
  const safe = Math.max(0, Math.round(seconds));
  if (safe >= 3600) return `${Math.floor(safe / 3600)} 小时 ${Math.floor((safe % 3600) / 60)} 分`;
  if (safe >= 60) return `${Math.floor(safe / 60)} 分 ${safe % 60} 秒`;
  return `${safe} 秒`;
}

function estimateRemaining(progressPercent: number, elapsedSeconds: number) {
  if (progressPercent <= 0 || progressPercent >= 100 || elapsedSeconds <= 0) return '正在计算';
  const midpoint = Math.min(30 * 60, Math.max(10, elapsedSeconds * (100 - progressPercent) / progressPercent));
  const lower = Math.max(5, Math.round(midpoint * 0.65));
  const upper = Math.max(lower, Math.round(midpoint * 1.5));
  return `${formatDuration(lower)}–${formatDuration(upper)}（估算）`;
}

export function LanAddresses({ urls }: { urls: readonly string[] }) {
  const group = useId();
  const [entry, setEntry] = useState<LanEntry>(lanEntries[0]);
  const addresses = lanEntryAddresses(urls, entry, typeof window !== 'undefined' ? window.location.origin : undefined);
  const [receipt, setReceipt] = useState<{ url: string; copied: boolean } | null>(null);
  useEffect(() => {
    if (!receipt?.copied) return;
    const timer = window.setTimeout(() => setReceipt(null), 2500);
    return () => window.clearTimeout(timer);
  }, [receipt]);

  const copy = async (url: string, button: HTMLButtonElement) => {
    try {
      await copyText(url, button.parentElement || document.body);
      setReceipt({ url, copied: true });
    } catch {
      setReceipt({ url, copied: false });
    }
  };
  return (
    <div className={styles.addresses} role="group" aria-label="局域网访问地址">
      <div className={styles.entries} role="radiogroup" aria-label="打开链接后进入">
        {lanEntries.map(option => (
          <label key={option.id}>
            <input type="radio" name={group} checked={entry.id === option.id} value={option.id}
              onChange={() => { setEntry(option); setReceipt(null); }} />
            <span><WorkspaceIcon name={option.id} size={16} />{option.label}</span>
          </label>
        ))}
      </div>
      {addresses.map(({ url, current }) => {
        const copied = receipt?.url === url && receipt.copied;
        return (
          <div key={url} className={styles.addressRow}>
            <div className={styles.addressText}>
              {current && addresses.length > 1 && <small>当前连接</small>}
              <a href={url} target="_blank" rel="noreferrer">{url}</a>
            </div>
            <button type="button" aria-label={(copied ? '已复制 ' : '复制地址 ') + url} onClick={(event) => void copy(url, event.currentTarget)}>
              <WorkspaceIcon name={copied ? 'check' : 'copy'} size={15} />
              {copied ? '已复制' : '复制地址'}
            </button>
            {receipt?.url === url && !receipt.copied && <span role="status">无法自动复制，请选中上方地址手动复制。</span>}
          </div>
        );
      })}
    </div>
  );
}

export default function RuntimeNetworkModeControl({ compact = false }: { compact?: boolean }) {
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [connectedDevices, setConnectedDevices] = useState<number | null>();
  const [operationId, setOperationId] = useState('');
  const [targetMode, setTargetMode] = useState<NetworkMode | null>(null);
  const [password, setPassword] = useState('');
  const [passwordFormOpen, setPasswordFormOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localStartedAt, setLocalStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [message, setMessage] = useState('');
  const handledOperation = useRef('');
  const restartState = status?.restartStatus?.state;
  const switching = busy || Boolean(restartState && activeStates.has(restartState));

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/runtime', { cache: 'no-store' });
      if (!response.ok) throw new Error('网络状态读取失败');
      const next = await response.json() as RuntimeStatus;
      setRefreshFailed(false);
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
      setRefreshFailed(true);
    }
  }, [operationId, status?.port]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), getRuntimeStatusPollIntervalMs(switching));
    return () => window.clearInterval(timer);
  }, [refresh, switching]);

  useEffect(() => {
    if (status?.networkMode !== 'lan') {
      setConnectedDevices(undefined);
      return;
    }
    let active = true;
    const refreshPresence = async () => {
      try {
        const response = await fetch('/api/runtime/presence', { cache: 'no-store' });
        if (!response.ok) throw new Error('在线设备统计不可用');
        const data = await response.json() as RuntimePresenceStatus;
        if (active) setConnectedDevices(Number.isSafeInteger(data.connectedDevices) && data.connectedDevices >= 0 ? data.connectedDevices : null);
      } catch {
        if (active) setConnectedDevices(null);
      }
    };
    void refreshPresence();
    const timer = window.setInterval(() => void refreshPresence(), 20_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [status?.networkMode]);

  useEffect(() => {
    if (!busy && !activeStates.has(status?.restartStatus?.state || 'failed')) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [busy, status?.restartStatus?.state]);

  const startSwitch = async (mode: NetworkMode, force = false) => {
    if (mode === 'lan' && password.trim().length < 8) {
      setMessage('管理员密码至少需要 8 位。');
      return;
    }
    if (mode === 'local' && !force) {
      const warning = loopbackHosts.has(window.location.hostname)
        ? '其他设备将断开与主机的连接。'
        : '当前页面和其他局域网设备将断开连接，之后只能在主机上访问。';
      if (!window.confirm(warning + '请先确认各设备的改动已同步。\n\n关闭局域网共享？')) return;
    }
    setBusy(true);
    setLocalStartedAt(Date.now());
    setOperationId('');
    setTargetMode(mode);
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
        setLocalStartedAt(null);
        setTargetMode(null);
        setMessage('已取消切换，当前任务会继续运行。');
        return;
      }
      if (!response.ok) {
        setBusy(false);
        setLocalStartedAt(null);
        setTargetMode(null);
        setMessage(result.error || '网络模式切换请求失败。');
        return;
      }
      handledOperation.current = '';
      setOperationId(result.operationId || '');
      setTargetMode(mode);
      setMessage(mode === 'lan' ? '正在准备局域网服务…' : loopbackHosts.has(window.location.hostname)
        ? '正在切回本机访问…' : '已提交关闭请求。当前地址断开后，请在运行 SANMAO.AI 的主机上继续使用。');
    } catch (error) {
      setBusy(false);
      setLocalStartedAt(null);
      setTargetMode(null);
      setMessage(error instanceof Error ? error.message : '网络模式切换请求失败。');
    }
  };

  const lan = status?.networkMode === 'lan';
  const lanUrls = status?.lanUrls || [];
  const canSwitch = !refreshFailed && status?.canSwitchNetworkMode === true;
  const restartStatus = status?.restartStatus;
  const parsedStartedAt = restartStatus?.startedAt ? Date.parse(restartStatus.startedAt) : NaN;
  const restartMatchesCurrent = Boolean(restartStatus && (
    (operationId && restartStatus.operationId === operationId)
    || (!busy && activeStates.has(restartStatus.state || 'failed'))
    || (!operationId && busy && localStartedAt && restartStatus.targetMode === targetMode && parsedStartedAt >= localStartedAt - 2_000)
  ));
  const currentRestartStatus = restartMatchesCurrent ? restartStatus : null;
  const activeTargetMode = currentRestartStatus?.targetMode || targetMode || (switching ? restartStatus?.targetMode : null) || null;
  const startedAt = Number.isFinite(parsedStartedAt) && restartMatchesCurrent ? parsedStartedAt : localStartedAt;
  const elapsedSeconds = startedAt ? Math.max(0, (now - startedAt) / 1_000) : 0;
  const progressPercent = Math.max(0, Math.min(100, Math.round(currentRestartStatus?.progressPercent ?? (switching ? 0 : 100))));
  const showProgress = Boolean(activeTargetMode && (switching || (operationId && restartStatus?.operationId === operationId && !activeStates.has(restartState || 'failed'))));
  const progressMessage = currentRestartStatus?.progressMessage || (switching ? '正在启动进程并准备服务。' : '网络模式切换已结束。');

  return (
    <section className={`${styles.card} ${compact ? styles.compact : ''}`} aria-live="polite">
      <div className={styles.heading}>
        <h3>局域网共享</h3>
        <span className={`${styles.badge} ${lan && !refreshFailed ? styles.enabled : styles.local}`}>
          {refreshFailed && !switching ? '状态未知' : lan ? '已开启' : status ? '仅本机' : '读取中…'}
        </span>
      </div>
      {refreshFailed && !switching ? (
        <div className={styles.actions}>
          <p className={styles.description}>无法读取主机状态，请检查连接。</p>
          <button type="button" className={styles.secondary} onClick={() => void refresh()}>重新检查</button>
        </div>
      ) : status && (
        <p className={styles.description}>
          {lan
            ? lanUrls.length > 0 && !refreshFailed
              ? '选择打开的页面，把地址发给同一网络的设备。登录后，画布和对话都会同步。'
              : '已登录的设备共用主机上的画布和对话。'
            : '目前只有本机可以访问。开启后，同一网络内的设备可用管理员密码登录，共用这台主机的画布和对话。'}
        </p>
      )}
      {lan && lanUrls.length > 0 && !refreshFailed && <LanAddresses urls={lanUrls} />}
      {lan && !refreshFailed && (lanUrls.length === 0 ? (
        <p className={styles.addressHint}>未检测到局域网地址，请确认主机已连接 Wi-Fi 或网线。</p>
      ) : (
        <p className={styles.addressHint}>链接不含密码。请避免在两台设备上同时编辑同一画布或对话。</p>
      ))}
      {lan && !refreshFailed && <p className={styles.presence}>
        <strong>{connectedDevices === undefined ? '正在统计…' : connectedDevices === null ? '暂时无法统计' : `在线 ${connectedDevices} 台`}</strong>
        <span>按最近 90 秒内活跃的浏览器统计</span>
      </p>}
      {!status ? null : status.canSwitchNetworkMode === false ? (
        <p className={styles.addressHint}>请在运行 SANMAO.AI 的 Windows 主机本机或已登录的局域网页面切换网络模式。</p>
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
            <button type="submit" disabled={!canSwitch || switching || password.trim().length < 8}>{switching ? '正在开启…' : '确认并开启'}</button>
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
            <button type="button" disabled={switching || !canSwitch} onClick={() => { setPasswordFormOpen(true); setMessage(''); setOperationId(''); setTargetMode(null); setLocalStartedAt(null); }}>
              {switching ? '正在切换…' : '开启局域网共享'}
            </button>
          )}
        </div>
      )}
      {message ? <p className={`${styles.message} ${restartState === 'failed' || restartState === 'failed-rolled-back' ? styles.error : ''}`} role="status">{message}</p> : null}
      {showProgress ? (
        <div className={styles.progressPanel} aria-live="polite">
          <div className={styles.progressHeading}>
            <span>{progressMessage}</span>
            <strong>{progressPercent}%</strong>
          </div>
          <div
            className={styles.progressTrack}
            role="progressbar"
            aria-label="网络模式切换进度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressPercent}
          >
            <span style={{ width: `${progressPercent}%` }} />
          </div>
          <div className={styles.progressMeta}>
            <span>已用 {formatDuration(elapsedSeconds)}</span>
            {switching ? <span>预计剩余 {estimateRemaining(progressPercent, elapsedSeconds)}</span> : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
