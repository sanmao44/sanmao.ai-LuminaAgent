import type { AgentAssistantRunCheckpoint, AgentAssistantRunStatus, AgentGeneratedFile } from './agent';
import type { CreativeReviewReport } from './creative-review';

export const SAVED_IMAGE_UNVERIFIABLE = 'saved_image_unverifiable';

/** Server-owned receipt for one fully saved and technically reviewed image. */
export type AgentSavedImageDelivery = {
  report: CreativeReviewReport;
  sha256: string;
  generationTaskId: string;
  modelId: string;
  modelName: string;
  providerName: string;
  projectFile?: AgentGeneratedFile;
};

/** Set by the server only when an interrupted run has a matching receipt. */
export type AgentAssistantRunImageDeliveryStatus = AgentAssistantRunStatus & {
  savedImageDeliveryAvailable?: true;
};

export type VerifySavedAgentImage = (input: {
  artifactRef: string;
  sha256: string;
  signal: AbortSignal;
}) => Promise<boolean>;

/** Recognize a billable image tool even if its checkpoint metadata is incomplete. */
export function isAgentImageToolCheckpoint(checkpoint?: AgentAssistantRunCheckpoint) {
  return checkpoint?.toolName === 'image_generate' || checkpoint?.toolName === 'image_edit';
}

export function isSavedAgentImageCheckpoint(checkpoint?: AgentAssistantRunCheckpoint) {
  return isAgentImageToolCheckpoint(checkpoint)
    && checkpoint?.phase === 'after_tool'
    && checkpoint.outcome === 'completed'
    && checkpoint.replay === 'safe'
    && typeof checkpoint.outputDigest === 'string'
    && /^[a-f0-9]{64}$/.test(checkpoint.outputDigest);
}
