import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentProjectAccessRequest, AgentProjectAccessState, AgentProjectPickResult } from '@/packages/contracts/project-command';

const endpoint = '/api/agent/project-access';

export function useAgentProjectAccess(enabled: boolean) {
  const [access, setAccess] = useState<AgentProjectAccessState | null>(null);
  const [busy, setBusy] = useState(false);
  const pendingAction = useRef(false);
  const generation = useRef(0);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (pendingAction.current) return;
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

  async function update<T>(request: RequestInit, apply: (data: T) => AgentProjectAccessState) {
    if (pendingAction.current) throw new Error('项目操作正在进行，请稍等。');
    pendingAction.current = true;
    setBusy(true);
    ++generation.current;
    try {
      const response = await fetch(endpoint, request);
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(typeof data?.error === 'string' ? data.error : '项目操作失败，请重试。');
      setAccess(apply(data as T));
      return data as T;
    } finally {
      pendingAction.current = false;
      setBusy(false);
    }
  }

  const post = (body: AgentProjectAccessRequest) => ({
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const changeProjectAccess = (directory: string | null) => update<AgentProjectAccessState>(directory ? post({ directory }) : { method: 'DELETE' }, (data) => data);
  const pickProjectDirectory = async () => (await update<AgentProjectPickResult>(post({ action: 'pick' }), (data) => data.access)).directory;
  const setProjectWriteAccess = (directory: string, write: boolean) => update<AgentProjectAccessState>(post({ action: 'write', directory, write }), (data) => data);
  const removeProjectDirectory = (directory: string) => update<AgentProjectAccessState>(post({ action: 'remove', directory }), (data) => data);

  const projectGrant = access?.grant && access.grant.expiresAt > Date.now() ? access.grant : null;
  return { access, busy, projectGrant, refresh, changeProjectAccess, pickProjectDirectory, setProjectWriteAccess, removeProjectDirectory };
}
