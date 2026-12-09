export type AgentProjectArtifactSaveErrorCode =
  | 'INVALID_ARTIFACT_ID'
  | 'INVALID_DIRECTORY'
  | 'PROJECT_NOT_AUTHORIZED'
  | 'PROJECT_READ_ONLY'
  | 'ARTIFACT_NOT_FOUND'
  | 'FILE_ALREADY_EXISTS'
  | 'WRITE_FAILED';

export function projectDeliveryImageName(ref: string) {
  return /^\/api\/storage\/file\?name=([0-9A-Za-z._-]+\.(?:png|jpe?g|webp|gif|bmp|svg))$/i.exec(ref)?.[1];
}

export type AgentProjectArtifactSaveRequest = { directory: string };
export type AgentProjectArtifactSaveInput = { artifactId: string; directory: string };
export type AgentProjectArtifactSaveReceipt = { artifactId: string; fileName: string; size: number };
export type AgentProjectArtifactWriteFailure = { ok: false; errorCode: AgentProjectArtifactSaveErrorCode; error: string };
export type AgentProjectArtifactWriteResult = { ok: true; fileName: string; size: number } | AgentProjectArtifactWriteFailure;
export type AgentProjectArtifactSaveResult = ({ ok: true } & AgentProjectArtifactSaveReceipt) | AgentProjectArtifactWriteFailure;
export type AgentProjectArtifactStatus = { projectSaved?: boolean; projectFileName?: string; projectSaveError?: string };

/** Infrastructure port for a non-overwriting generated-artifact save into one selected, authorized project. */
export interface AgentProjectArtifactDeliveryPort {
  save(input: AgentProjectArtifactSaveInput): Promise<AgentProjectArtifactSaveResult>;
  copyGeneratedImage?(input: { directory: string; artifactRef: string; storagePath?: string }): Promise<AgentProjectArtifactWriteResult>;
  copyGeneratedFile?(input: { directory: string; sourcePath: string; sourceRoot: string; name: string }): Promise<AgentProjectArtifactWriteResult>;
}
