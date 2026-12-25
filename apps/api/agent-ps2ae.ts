import { randomUUID } from 'node:crypto';
import { applicationJson } from './agent-application-contract';
import { PS2AE } from '@/packages/contracts/ps2ae';
import type { SkillCapabilityPorts } from '@/packages/contracts/skill';
import type { RuntimeObserver } from '@/packages/contracts/observability';
import { runPs2AeTool } from '@/packages/tool-runtime/ps2ae-capability';

export async function preparePs2Ae(input: {
  skillsEnabled: boolean;
  skills: Pick<SkillCapabilityPorts, 'readSkill' | 'recordSkillUsage'>;
  signal: AbortSignal;
  runId?: string | null;
  observer: RuntimeObserver;
  blocked: (toolId: string) => boolean;
}) {
  const base = { files: [], images: [], deliverable: 'TEXT', toolSupport: true };
  if (!input.skillsEnabled || !input.skills.readSkill(PS2AE.id, { pending: false })?.enabled) {
    return applicationJson({ ...base, ok: true, message: `「${PS2AE.name}」技能未启用。可在「技能管理」中启用，或从聊天框「＋」直接打开图层整理工具。` });
  }
  const result = await runPs2AeTool({
    kind: 'prepare', signal: input.signal, runId: input.runId || randomUUID(), observer: input.observer, blocked: input.blocked,
  });
  input.signal.throwIfAborted();
  if (result.status !== 'prepared') return applicationJson({ ...base, ok: false, message: result.message }, { publicError: result.message });
  try { input.skills.recordSkillUsage(PS2AE.id, { pending: false }); } catch { /* Usage metrics are optional. */ }
  return applicationJson({ ...base, ok: true, message: result.message, skills: [{ id: PS2AE.id, name: PS2AE.name }] });
}
