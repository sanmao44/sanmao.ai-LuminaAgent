import type { AgentClientFile } from '../agent-client';
import type { ChatHistoryMessage } from '../client-history';
import { collectOfficePdfSources } from '../../packages/agent-core/office-pdf';

export type AgentArtifactReference = Pick<
  AgentClientFile,
  'name' | 'mimeType' | 'artifactId' | 'size'
>;

/** Project persisted artifact metadata into the bounded Agent history input. */
export function historyArtifactFiles(
  message: Pick<ChatHistoryMessage, 'role' | 'files'> | null | undefined,
): AgentArtifactReference[] {
  if (!message || message.role !== 'assistant' || !Array.isArray(message.files)) return [];
  return message.files
    .filter((file) => file && typeof file.artifactId === 'string' && !file.content)
    .slice(0, 8)
    .map((file) => ({
      name: file.name,
      mimeType: file.mimeType,
      artifactId: file.artifactId,
      size: file.size,
    }));
}

/** File-only context excludes chat text and is independent of the model history window. */
export function officePdfSourcesForHistory(messages: ReadonlyArray<Pick<ChatHistoryMessage, 'files'>>) {
  return collectOfficePdfSources(function* () {
    for (let index = messages.length - 1; index >= 0; index--) yield* messages[index].files || [];
  }());
}
