import type { AgentQueuedFile, AgentQueuedReference, AgentQueuedTurn } from '@/packages/contracts/agent-queue';
import { isAgentReasoningEffort } from '@/packages/contracts/agent-reasoning';
import { isAgentProjectDirectory, isAgentProjectGrantRevision } from '@/packages/contracts/project-command';
import { isAgentInteractionMode } from '@/packages/contracts/planning';

export const MAX_QUEUED_AGENT_TURNS = 20;

function text(value: unknown, max = 120_000) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function positiveNumber(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

function normalizeReference(value: unknown, index: number): AgentQueuedReference | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const kind = raw.kind === 'video' || raw.kind === 'text' ? raw.kind : 'image';
  const name = text(raw.name, 160) || `引用素材 ${index + 1}`;
  const url = text(raw.url, 2_000_000);
  const content = text(raw.text, 700_000);
  if (kind === 'text' ? !content : !url) return null;
  return {
    id: text(raw.id, 160) || `queued-ref-${index + 1}`,
    kind,
    name,
    ...(url ? { url } : {}),
    ...(content ? { text: content } : {}),
    ...(text(raw.mimeType, 120) ? { mimeType: text(raw.mimeType, 120) } : {}),
    ...(text(raw.nodeId, 160) ? { nodeId: text(raw.nodeId, 160) } : {}),
    ...(positiveNumber(raw.width) !== undefined ? { width: positiveNumber(raw.width) } : {}),
    ...(positiveNumber(raw.height) !== undefined ? { height: positiveNumber(raw.height) } : {}),
  };
}

function normalizeFile(value: unknown, index: number): AgentQueuedFile | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const name = text(raw.name, 240);
  const mimeType = text(raw.mimeType, 160) || 'application/octet-stream';
  if (!name) return null;
  const encoding = raw.encoding === 'base64' ? 'base64' : raw.encoding === 'utf8' ? 'utf8' : undefined;
  const content = text(raw.content, 700_000);
  const id = text(raw.id, 160) || `queued-file-${index + 1}`;
  return {
    id,
    name,
    mimeType,
    ...(content ? { content } : {}),
    ...(encoding ? { encoding } : {}),
    ...(positiveNumber(raw.size) !== undefined ? { size: positiveNumber(raw.size) } : {}),
    ...(text(raw.artifactId, 240) ? { artifactId: text(raw.artifactId, 240) } : {}),
    ...(text(raw.downloadUrl, 2_000) ? { downloadUrl: text(raw.downloadUrl, 2_000) } : {}),
  };
}

/** Normalize persisted queue data and discard malformed entries without throwing. */
export function normalizeAgentQueuedTurns(value: unknown): AgentQueuedTurn[] {
  if (!Array.isArray(value)) return [];
  const result: AgentQueuedTurn[] = [];
  const seen = new Set<string>();
  for (const [index, candidate] of value.entries()) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
    const raw = candidate as Record<string, unknown>;
    const id = text(raw.id, 160);
    const content = text(raw.content);
    if (!id || !content || seen.has(id)) continue;
    const references = Array.isArray(raw.references)
      ? raw.references.map(normalizeReference).filter((item): item is AgentQueuedReference => Boolean(item))
      : [];
    const files = Array.isArray(raw.files)
      ? raw.files.map(normalizeFile).filter((item): item is AgentQueuedFile => Boolean(item))
      : [];
    const followUp = raw.followUp && typeof raw.followUp === 'object' && !Array.isArray(raw.followUp)
      ? {
          messageId: text((raw.followUp as Record<string, unknown>).messageId, 160),
          role: (raw.followUp as Record<string, unknown>).role === 'assistant' ? 'assistant' as const : 'user' as const,
          content: text((raw.followUp as Record<string, unknown>).content, 120_000),
        }
      : undefined;
    const createdAt = Number(raw.createdAt);
    const item: AgentQueuedTurn = {
      id,
      content,
      references,
      files,
      ...(text(raw.task, 120) ? { task: text(raw.task, 120) } : {}),
      ...(raw.deliverable === 'IMAGE' || raw.deliverable === 'TEXT' || raw.deliverable === 'BOTH' || raw.deliverable === 'CLARIFY' || raw.deliverable === 'OTHER'
        ? { deliverable: raw.deliverable } : {}),
      ...(positiveNumber(raw.durationSeconds) !== undefined ? { durationSeconds: positiveNumber(raw.durationSeconds) } : {}),
      ...(followUp?.messageId && followUp.content ? { followUp } : {}),
      ...(text(raw.skillId, 160) ? { skillId: text(raw.skillId, 160) } : {}),
      ...(raw.audioTask === 'subtitle' ? { audioTask: 'subtitle' as const } : {}),
      ...(text(raw.audioTranscriptionModelId, 160) ? { audioTranscriptionModelId: text(raw.audioTranscriptionModelId, 160) } : {}),
      ...(text(raw.model, 240) ? { model: text(raw.model, 240) } : {}),
      ...(isAgentReasoningEffort(raw.reasoningEffort) ? { reasoningEffort: raw.reasoningEffort } : {}),
      ...(raw.projectDirectory !== undefined ? { projectDirectory: isAgentProjectDirectory(raw.projectDirectory) ? raw.projectDirectory : null } : {}),
      ...(raw.projectDirectory !== null && (raw.projectDirectory === undefined || isAgentProjectDirectory(raw.projectDirectory))
        && isAgentProjectGrantRevision(raw.projectGrantRevision) ? { projectGrantRevision: raw.projectGrantRevision } : {}),
      ...(text(raw.imageModelId, 240) ? { imageModelId: text(raw.imageModelId, 240) } : {}),
      ...(raw.webMode === 'off' || raw.webMode === 'always' || raw.webMode === 'auto' ? { webMode: raw.webMode } : {}),
      ...(isAgentInteractionMode(raw.interactionMode) ? { interactionMode: raw.interactionMode } : {}),
      createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : Date.now() + index,
    };
    seen.add(id);
    result.push(item);
    if (result.length >= MAX_QUEUED_AGENT_TURNS) break;
  }
  return result;
}

export function enqueueAgentTurn(queue: readonly AgentQueuedTurn[], turn: AgentQueuedTurn) {
  const normalized = normalizeAgentQueuedTurns(queue);
  if (normalized.some((item) => item.id === turn.id)) return normalized;
  return [...normalized, turn].slice(0, MAX_QUEUED_AGENT_TURNS);
}

export function removeQueuedAgentTurn(queue: readonly AgentQueuedTurn[], id: string) {
  return normalizeAgentQueuedTurns(queue).filter((item) => item.id !== id);
}

export function firstQueuedAgentTurn(queue: readonly AgentQueuedTurn[]) {
  return normalizeAgentQueuedTurns(queue)[0] || null;
}

export type AgentQueueEdit = { kind: 'remove' | 'prioritize' } | { kind: 'edit'; content: string };

export function editAgentQueue(queue: readonly AgentQueuedTurn[], id: string, action: AgentQueueEdit) {
  const turns = normalizeAgentQueuedTurns(queue);
  const index = turns.findIndex((turn) => turn.id === id);
  if (index < 0) return turns;
  if (action.kind === 'remove') return turns.filter((turn) => turn.id !== id);
  if (action.kind === 'prioritize') return [turns[index], ...turns.filter((turn) => turn.id !== id)];
  if (action.kind === 'edit' && action.content.trim()) {
    const updated = text(action.content);
    const { projectGrantRevision: _previousGrant, ...turn } = turns[index];
    if (turn.content !== updated) turns[index] = { ...turn, content: updated };
  }
  return turns;
}
