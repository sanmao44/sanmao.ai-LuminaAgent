'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { McpCatalogRuntimeSummary } from '@/packages/contracts/mcp-runtime';
import { ensureAgentFilesystemReady, readAgentFilesystemStatus } from './agent-project-filesystem';

export function useAgentProjectFilesystem(directory: string | null, projectAvailable: boolean) {
  const [status, setStatus] = useState<McpCatalogRuntimeSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState('');
  const generation = useRef(0);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const request = ++generation.current;
    if (!directory || !projectAvailable) {
      setStatus(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const next = await readAgentFilesystemStatus(fetch, signal);
      if (!signal?.aborted && request === generation.current) setStatus(next);
    } catch {
      if (!signal?.aborted && request === generation.current) setStatus(null);
    } finally {
      if (!signal?.aborted && request === generation.current) setLoading(false);
    }
  }, [directory, projectAvailable]);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    const onFocus = () => { void refresh(); };
    window.addEventListener('focus', onFocus);
    return () => {
      controller.abort();
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  const enable = useCallback(async () => {
    if (!directory || !projectAvailable || working) return;
    setWorking(true);
    setProgress('正在检查本地文件工具…');
    try {
      const next = await ensureAgentFilesystemReady(fetch, setProgress);
      setStatus(next);
      return next;
    } finally {
      setWorking(false);
      setProgress('');
    }
  }, [directory, projectAvailable, working]);

  const ready = status?.enabled === true && status.running && !status.argsStale;
  return { status, loading, working, progress, ready, refresh, enable };
}
