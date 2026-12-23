import type { ArtifactDescriptor, DocumentInput, PresentationInput, SpreadsheetInput } from '../contracts/artifact';
import type { ChatMessage } from '../contracts/chat';
import type { ToolCall, ToolRuntimeState } from './capability-state';
import type { AgentGeneratedFile } from '../contracts/agent';

export type ArtifactCapabilityInput = {
  state: ToolRuntimeState & { generatedArtifactCount: number };
  call: ToolCall;
  args: Record<string, unknown>;
  signal: AbortSignal;
  imageStoragePath?: string;
  infrastructure: ArtifactCapabilityInfrastructure;
};

export type ArtifactCapabilityInfrastructure = {
  maxPerTurn: number;
  isValidArtifactId: (id: unknown) => boolean;
  getStorageRoots: (configuredPath: string) => readonly string[];
  generateDocumentArtifact: (input: DocumentInput, store?: unknown, options?: { imageRoots: readonly string[] }) => Promise<{ artifact: ArtifactDescriptor; warnings: string[] }>;
  generateSpreadsheetArtifact: (input: SpreadsheetInput) => Promise<{ artifact: ArtifactDescriptor; warnings: string[] }>;
  generatePresentationArtifact: (input: PresentationInput, store?: unknown, options?: { imageRoots: readonly string[] }) => Promise<{ artifact: ArtifactDescriptor; warnings: string[] }>;
  collectArchiveEntries: (ids: readonly string[]) => Promise<{ entries: readonly { name: string; data: Uint8Array }[]; missing: string[] }>;
  generateArchiveArtifact: (input: { filename?: unknown; entries: readonly { name: string; data: Uint8Array }[] }) => Promise<{ artifact: ArtifactDescriptor; warnings: string[] }>;
  saveArtifactToProject?: (artifactId: string) => Promise<{ fileName: string } | { error: string } | null>;
};

type ProjectSaveOutcome = { fileName: string } | { error: string };

export function generatedFileFromArtifact(artifact: ArtifactDescriptor, projectSave?: ProjectSaveOutcome): AgentGeneratedFile {
  return {
    name: artifact.name, mimeType: artifact.mimeType, size: artifact.size, artifactId: artifact.id, downloadUrl: artifact.downloadUrl,
    ...(projectSave && 'fileName' in projectSave ? { projectSaved: true, projectFileName: projectSave.fileName } : {}),
    ...(projectSave && 'error' in projectSave ? { projectSaveError: projectSave.error } : {}),
  };
}

function projectSaveFeedback(projectSave?: ProjectSaveOutcome) {
  if (!projectSave) return {};
  return 'fileName' in projectSave ? { savedToProject: projectSave.fileName } : { projectSaveError: projectSave.error };
}

async function saveGeneratedArtifact(infrastructure: ArtifactCapabilityInfrastructure, artifact: ArtifactDescriptor): Promise<ProjectSaveOutcome | undefined> {
  try { return await infrastructure.saveArtifactToProject?.(artifact.id) || undefined; }
  catch { return { error: '自动存入项目失败；生成文件仍可下载。' }; }
}

function artifactToolError(call: ToolCall, error: unknown): ChatMessage {
  const message = error instanceof Error ? error.message : typeof error === 'string' && error.trim() ? error : '文件生成失败';
  return { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: false, error: message }) };
}

export async function executeArtifactCapability(input: ArtifactCapabilityInput): Promise<ChatMessage> {
  const { state, call, args, signal, infrastructure } = input;
  const toolName = String(call.function?.name || '');
  if (state.generatedArtifactCount >= infrastructure.maxPerTurn) return artifactToolError(call, `本轮最多生成 ${infrastructure.maxPerTurn} 个文件，请分次生成或减少文件数量。`);
  try {
    const artifactOptions = { imageRoots: infrastructure.getStorageRoots(input.imageStoragePath?.trim() || '') };
    if (toolName === 'document_generate') {
      const result = await infrastructure.generateDocumentArtifact(args as DocumentInput, undefined, artifactOptions);
      state.generatedArtifactCount += 1;
      const projectSave = await saveGeneratedArtifact(infrastructure, result.artifact);
      const file = generatedFileFromArtifact(result.artifact, projectSave);
      state.generatedFiles.push(file);
      return { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: true, file, ...projectSaveFeedback(projectSave), warnings: result.warnings }) };
    }
    if (toolName === 'spreadsheet_generate') {
      const result = await infrastructure.generateSpreadsheetArtifact(args as SpreadsheetInput);
      state.generatedArtifactCount += 1;
      const projectSave = await saveGeneratedArtifact(infrastructure, result.artifact);
      const file = generatedFileFromArtifact(result.artifact, projectSave);
      state.generatedFiles.push(file);
      return { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: true, file, ...projectSaveFeedback(projectSave), warnings: result.warnings }) };
    }
    if (toolName === 'presentation_generate') {
      const result = await infrastructure.generatePresentationArtifact(args as PresentationInput, undefined, artifactOptions);
      state.generatedArtifactCount += 1;
      const projectSave = await saveGeneratedArtifact(infrastructure, result.artifact);
      const file = generatedFileFromArtifact(result.artifact, projectSave);
      state.generatedFiles.push(file);
      return { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: true, file, ...projectSaveFeedback(projectSave), warnings: result.warnings }) };
    }
    const requestedIds = Array.isArray(args.artifactIds) ? args.artifactIds : [];
    if (requestedIds.some((id: unknown) => !infrastructure.isValidArtifactId(id))) {
      return artifactToolError(call, '存在无效的文件 ID，已取消打包。');
    }
    const thisTurnIds = args.includeGeneratedThisTurn === false ? [] : state.generatedFiles.map((file) => file.artifactId).filter((id): id is string => typeof id === 'string');
    const ids = Array.from(new Set([...thisTurnIds, ...requestedIds.map(String)]));
    if (!ids.length) return artifactToolError(call, '没有可打包的文件：请先生成文件，或提供有效的 artifactIds。');
    const collected = await infrastructure.collectArchiveEntries(ids);
    if (!collected.entries.length) {
      return artifactToolError(call, '没有读到任何指定文件，可能是指定的文件已过期或被清理，或者无法读取。请重新生成后再打包。');
    }
    if (collected.missing.length) {
      return artifactToolError(call, '部分指定文件不存在或无法读取，未生成不完整的 ZIP。请重新生成缺失文件后再打包。');
    }
    const result = await infrastructure.generateArchiveArtifact({ filename: args.filename, entries: collected.entries });
    state.generatedArtifactCount += 1;
    const projectSave = await saveGeneratedArtifact(infrastructure, result.artifact);
    const file = generatedFileFromArtifact(result.artifact, projectSave);
    state.generatedFiles.push(file);
    return { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: true, file, ...projectSaveFeedback(projectSave), included: collected.entries.length, warnings: result.warnings }) };
  } catch (error) {
    if (signal.aborted) throw signal.reason || error;
    return artifactToolError(call, error);
  }
}
