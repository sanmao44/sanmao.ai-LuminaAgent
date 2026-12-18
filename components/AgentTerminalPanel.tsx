'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentTerminalSession, AgentTerminalSessionSnapshot } from '@/packages/contracts/agent-terminal';
import { AGENT_TERMINAL_MAX_INPUT_LENGTH } from '@/packages/contracts/agent-terminal';
import styles from './AgentTerminalPanel.module.css';
import '@xterm/xterm/css/xterm.css';

const endpoint = '/api/agent/terminal';
const folderName = (directory: string) => directory.split(/[\\/]/u).filter(Boolean).at(-1) || directory;
const sessionStorageKey = (directory: string) => `sanmao-agent-terminal:${directory}`;

function stateLabel(state: AgentTerminalSession['state'] | null) {
  if (state === 'running') return '运行中';
  if (state === 'stopping') return '正在停止';
  if (state === 'exited') return '已退出';
  if (state === 'failed') return '启动失败';
  if (state === 'unknown') return '状态待核实';
  return '未启动';
}

async function post(body: Record<string, unknown>) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const value = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok) throw new Error(typeof value?.error === 'string' ? value.error : '终端请求失败，请重试。');
  return value;
}

export default function AgentTerminalPanel({ directory, projectReady }: { directory: string | null; projectReady: boolean }) {
  const [open, setOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [session, setSession] = useState<AgentTerminalSession | null>(null);
  const [error, setError] = useState('');
  const [terminalReady, setTerminalReady] = useState(false);
  const terminalHost = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<import('@xterm/xterm').Terminal | null>(null);
  const fitRef = useRef<import('@xterm/addon-fit').FitAddon | null>(null);
  const inputQueue = useRef<Promise<void>>(Promise.resolve());
  const pendingInput = useRef('');
  const inputTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const outputCursor = useRef(new Map<string, number>());
  const truncationNotice = useRef(new Set<string>());

  const sendInput = useCallback((sessionId: string, value: string) => {
    if (!value) return;
    const pieces: string[] = [];
    for (let offset = 0; offset < value.length; offset += AGENT_TERMINAL_MAX_INPUT_LENGTH) {
      pieces.push(value.slice(offset, offset + AGENT_TERMINAL_MAX_INPUT_LENGTH));
    }
    for (const data of pieces) {
      inputQueue.current = inputQueue.current.then(async () => {
        await post({ action: 'write', sessionId, data });
      }).catch((failure: unknown) => {
        setError(failure instanceof Error ? failure.message : '终端输入没有送达。');
      });
    }
  }, []);

  const flushInput = useCallback((sessionId: string) => {
    if (inputTimer.current) clearTimeout(inputTimer.current);
    inputTimer.current = null;
    const value = pendingInput.current;
    pendingInput.current = '';
    sendInput(sessionId, value);
  }, [sendInput]);

  useEffect(() => {
    const host = terminalHost.current;
    if (!host) return;
    let disposed = false;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    let lastSize = '';
    let resizeListener: (() => void) | undefined;
    let inputSubscription: { dispose(): void } | undefined;
    let observer: ResizeObserver | undefined;
    let terminal: import('@xterm/xterm').Terminal | undefined;

    void Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')]).then(([terminalModule, fitModule]) => {
      if (disposed || !terminalHost.current) return;
      terminal = new terminalModule.Terminal({
        allowProposedApi: false,
        convertEol: true,
        cursorBlink: true,
        fontFamily: 'Consolas, "Cascadia Mono", "SFMono-Regular", monospace',
        fontSize: 13,
        scrollback: 5_000,
        theme: { background: '#0c111b', foreground: '#e5edf8', cursor: '#85b8ff', selectionBackground: '#35527a' },
      });
      const fit = new fitModule.FitAddon();
      terminal.loadAddon(fit);
      terminal.open(host);
      terminalRef.current = terminal;
      fitRef.current = fit;
      inputSubscription = terminal.onData((data) => {
        const sessionId = terminalHost.current?.dataset.sessionId;
        if (!sessionId) return;
        pendingInput.current += data;
        if (inputTimer.current) clearTimeout(inputTimer.current);
        if (data.includes('\r') || data.includes('\x03') || data.includes('\x04') || pendingInput.current.length >= AGENT_TERMINAL_MAX_INPUT_LENGTH) {
          flushInput(sessionId);
        } else {
          inputTimer.current = setTimeout(() => flushInput(sessionId), 150);
        }
      });
      const resize = () => {
        try {
          fit.fit();
          const size = `${terminal?.rows ?? 0}:${terminal?.cols ?? 0}`;
          const sessionId = terminalHost.current?.dataset.sessionId;
          if (!sessionId || size === lastSize) return;
          lastSize = size;
          if (resizeTimer) clearTimeout(resizeTimer);
          resizeTimer = setTimeout(() => {
            void post({ action: 'resize', sessionId, rows: terminal?.rows, columns: terminal?.cols })
              .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : '终端尺寸更新失败。'));
          }, 120);
        } catch { /* The panel can be measured again after it becomes visible. */ }
      };
      observer = new ResizeObserver(resize);
      observer.observe(host);
      resizeListener = resize;
      window.addEventListener('resize', resizeListener);
      setTerminalReady(true);
      requestAnimationFrame(resize);
    }).catch(() => setError('终端界面加载失败，请刷新页面后重试。'));

    return () => {
      disposed = true;
      if (inputTimer.current) clearTimeout(inputTimer.current);
      if (resizeTimer) clearTimeout(resizeTimer);
      observer?.disconnect();
      if (resizeListener) window.removeEventListener('resize', resizeListener);
      if (terminal) {
        terminal.dispose();
      }
      inputSubscription?.dispose();
      terminalRef.current = null;
      fitRef.current = null;
    };
  }, [flushInput]);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      try { fitRef.current?.fit(); } catch { /* The terminal may not be ready yet. */ }
      terminalRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open, terminalReady]);

  const startSession = useCallback(async (targetDirectory: string) => {
    setStarting(true);
    setError('');
    try {
      const storedId = window.sessionStorage.getItem(sessionStorageKey(targetDirectory));
      if (storedId) {
        const response = await fetch(`${endpoint}?sessionId=${encodeURIComponent(storedId)}&after=0`, { cache: 'no-store' }).catch(() => null);
        if (response?.ok) {
          const saved = await response.json() as AgentTerminalSessionSnapshot;
          if (saved.session.state === 'running' || saved.session.state === 'stopping' || saved.session.state === 'unknown') {
            setSession(saved.session);
            setOpen(true);
            return;
          }
        }
        window.sessionStorage.removeItem(sessionStorageKey(targetDirectory));
      }
      const fit = fitRef.current;
      const rows = Math.max(8, Math.min(240, terminalRef.current?.rows || 24));
      const columns = Math.max(20, Math.min(400, terminalRef.current?.cols || 80));
      const snapshot = await post({ action: 'start', directory: targetDirectory, rows, columns }) as unknown as AgentTerminalSessionSnapshot;
      setSession(snapshot.session);
      window.sessionStorage.setItem(sessionStorageKey(targetDirectory), snapshot.session.id);
      outputCursor.current.set(snapshot.session.id, 0);
      setOpen(true);
      if (fit) requestAnimationFrame(() => { try { fit.fit(); } catch { /* ResizeObserver retries after layout. */ } });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '终端启动失败，请重试。');
      setOpen(true);
    } finally { setStarting(false); }
  }, []);

  const openTerminal = useCallback(() => {
    if (!directory || !projectReady) return;
    setOpen(true);
    void startSession(directory);
  }, [directory, projectReady, startSession]);

  const stopSession = useCallback(async () => {
    if (!session) return;
    setError('');
    try {
      const snapshot = await post({ action: 'stop', sessionId: session.id }) as unknown as AgentTerminalSessionSnapshot;
      setSession(snapshot.session);
      if (snapshot.session.state === 'exited' || snapshot.session.state === 'failed') {
        window.sessionStorage.removeItem(sessionStorageKey(snapshot.session.directory));
      }
    } catch (failure) { setError(failure instanceof Error ? failure.message : '终端停止失败，请重试。'); }
  }, [session]);

  useEffect(() => {
    if (!open || !session) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const after = outputCursor.current.get(session.id) ?? 0;
        const response = await fetch(`${endpoint}?sessionId=${encodeURIComponent(session.id)}&after=${after}`, { cache: 'no-store' });
        const snapshot = await response.json().catch(() => null) as AgentTerminalSessionSnapshot | { error?: string } | null;
        if (!response.ok || !snapshot || !('session' in snapshot)) {
          throw new Error(snapshot && 'error' in snapshot && snapshot.error ? snapshot.error : '无法读取终端状态。');
        }
        if (snapshot.outputTruncated && !truncationNotice.current.has(session.id)) {
          terminalRef.current?.write('\r\n[较早的终端输出已超出保留上限]\r\n');
          truncationNotice.current.add(session.id);
        }
        for (const chunk of snapshot.output) terminalRef.current?.write(chunk.data);
        outputCursor.current.set(session.id, Math.max(after, snapshot.nextSequence - 1));
        setSession(snapshot.session);
        if (snapshot.error) setError(snapshot.error);
        if (!cancelled && (snapshot.session.state === 'running' || snapshot.session.state === 'stopping' || snapshot.session.state === 'unknown')) {
          timer = setTimeout(poll, 300);
        } else if (snapshot.session.state === 'exited' || snapshot.session.state === 'failed') {
          window.sessionStorage.removeItem(sessionStorageKey(snapshot.session.directory));
        }
      } catch (failure) {
        if (!cancelled) setError(failure instanceof Error ? failure.message : '无法读取终端输出。');
      }
    };
    void poll();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [open, session?.id]);

  const displayDirectory = session?.directory || directory;
  const sessionIsActive = session?.state === 'running' || session?.state === 'stopping' || session?.state === 'unknown';

  return (<>
    <button type="button" className={styles.launcher} onClick={openTerminal}
      disabled={!directory || !projectReady || starting}
      title={!directory ? '先选择一个本机项目' : !projectReady ? '本机终端仅在本机启动模式可用' : '打开当前项目的交互式终端'}
      aria-label={`打开终端${sessionIsActive ? '，会话运行中' : ''}`} aria-expanded={open} aria-haspopup="dialog">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M4 5h16v14H4z"/><path d="m7 9 3 3-3 3m5 0h5"/></svg>
      <span>终端</span>
      {sessionIsActive && <i aria-hidden="true" />}
    </button>
    <section className={`${styles.panel} ${open ? styles.open : styles.hidden}`} role="dialog" aria-modal="false" aria-label="项目终端">
      <header className={styles.header}>
        <div className={styles.title}>
          <strong>项目终端</strong>
          <span title={displayDirectory || ''}>{displayDirectory ? folderName(displayDirectory) : '未选择项目'}</span>
          <small className={session?.state === 'running' ? styles.running : ''}>{stateLabel(session?.state || null)}</small>
        </div>
        <div className={styles.actions}>
          <button type="button" onClick={() => displayDirectory && void startSession(displayDirectory)} disabled={!displayDirectory || !projectReady || starting || sessionIsActive} title="启动或重新启动当前项目的终端">{sessionIsActive ? '会话中' : starting ? '启动中…' : '启动终端'}</button>
          <button type="button" onClick={() => void stopSession()} disabled={!sessionIsActive} title="结束当前沙箱进程">停止</button>
          <button type="button" className={styles.close} onClick={() => setOpen(false)} aria-label="收起终端">收起</button>
        </div>
      </header>
      <div className={styles.notice}>项目目录内可读写；网络开放 DNS/HTTPS；收起面板不会停止命令。</div>
      {error && <div className={styles.error} role="status">{error}</div>}
      <div className={`${styles.terminal} ${terminalReady ? '' : styles.loading}`} ref={terminalHost}
        data-session-id={session?.id || ''} aria-label="终端输入与输出">
        {!terminalReady && <span>正在加载终端…</span>}
      </div>
    </section>
  </>);
}
