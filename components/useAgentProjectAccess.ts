import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentProjectAccessState } from '@/packages/contracts/project-command';

const endpoint = '/api/agent/project-access';

export function useAgentProjectAccess(enabled: boolean) {
  const [access, setAccess] = useState<AgentProjectAccessState | null>(null);
  const [busy, setBusy] = useState(false);
  const pendingWrite = useRef(false);
  const generation = useRef(0);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (pendingWrite.current) return;
    const request = ++generation.current;
    const response = await fetch(endpoint, { cache: 'no-store', signal }).catch(() => null);
    const state = response?.ok ? await response.json().catch(() => null) as AgentProjectAccessState | null : null;
    if (!signal?.aborted && request === generation.current) setAccess(state);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const update = () => { void refresh(controller.signal); };
    update();
    window.addEventListener('focus', update);
    return () => { controller.abort(); window.removeEventListener('focus', update); };
  }, [enabled, refresh]);

  useEffect(() => {
    if (!enabled || !access?.grant) return;
    const expires = setTimeout(() => { void refresh(); }, Math.max(0, access.grant.expiresAt - Date.now()));
    return () => clearTimeout(expires);
  }, [access, enabled, refresh]);

  async function changeProjectAccess(directory: string | null) {
    if (pendingWrite.current) return;
    pendingWrite.current = true;
    setBusy(true);
    ++generation.current;
    try {
      const response = await fetch(endpoint, directory ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ directory }),
      } : { method: 'DELETE' });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || typeof data.available !== 'boolean') {
        throw new Error(response.status === 400 ? '该目录已不在项目授权范围。' : '未能确认权限变更，请重试。');
      }
      setAccess(data as AgentProjectAccessState);
    } finally {
      pendingWrite.current = false;
      setBusy(false);
    }
  }

  const projectGrant = !busy && access?.grant && access.grant.expiresAt > Date.now() ? access.grant : null;
  return { access, busy, projectGrant, refresh, changeProjectAccess };
}
