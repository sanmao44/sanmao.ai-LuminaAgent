import type { AgentDeliverable, AgentInteractionMode } from './planning';
import type { AgentReasoningEffort } from './agent-reasoning';
import type { AgentProjectContext } from './project-command';

/** Serializable reference captured when a user submits a queued Agent turn. */
export type AgentQueuedReference = {
  id: string;
  kind: 'image' | 'video' | 'text';
  name: string;
  url?: string;
  text?: string;
  mimeType?: string;
  nodeId?: string;
  width?: number;
  height?: number;
};

/** Serializable file metadata/content captured for a queued Agent turn. */
export type AgentQueuedFile = {
  id: string;
  name: string;
  mimeType: string;
  content?: string;
  encoding?: 'utf8' | 'base64';
  size?: number;
  artifactId?: string;
  downloadUrl?: string;
};

/** A future Agent turn accepted while another turn is still running. */
export type AgentQueuedTurn = AgentProjectContext & {
  id: string;
  content: string;
  references: AgentQueuedReference[];
  files: AgentQueuedFile[];
  task?: string;
  deliverable?: AgentDeliverable;
  durationSeconds?: number;
  followUp?: {
    messageId: string;
    role: 'user' | 'assistant';
    content: string;
  };
  skillId?: string;
  audioTask?: 'subtitle';
  audioTranscriptionModelId?: string;
  model?: string;
  reasoningEffort?: AgentReasoningEffort;
  /** Public version only. The server requires the matching browser authorization. */
  projectGrantRevision?: string;
  imageModelId?: string;
  webMode?: 'off' | 'auto' | 'always';
  interactionMode?: AgentInteractionMode;
  createdAt: number;
};
