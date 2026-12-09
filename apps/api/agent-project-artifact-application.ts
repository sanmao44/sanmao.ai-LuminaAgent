import type {
  AgentProjectArtifactDeliveryPort,
  AgentProjectArtifactSaveInput,
  AgentProjectArtifactSaveResult,
} from '@/packages/contracts/project-artifact';
import type { AgentGeneratedFile } from '@/packages/contracts/agent';
import { isValidArtifactId, type TextArtifactDeliveryPort } from '@/packages/contracts/artifact';
import { projectDeliveryImageName } from '@/packages/contracts/project-artifact';
import { isAgentProjectDirectory } from '@/packages/contracts/project-command';

export async function saveAgentProjectArtifact(
  input: AgentProjectArtifactSaveInput,
  delivery: AgentProjectArtifactDeliveryPort,
): Promise<AgentProjectArtifactSaveResult> {
  if (!isValidArtifactId(input.artifactId)) {
    return { ok: false, errorCode: 'INVALID_ARTIFACT_ID', error: '文件标识无效，请重新生成文件。' };
  }
  if (!isAgentProjectDirectory(input.directory)) {
    return { ok: false, errorCode: 'INVALID_DIRECTORY', error: '请先选择一个有效的本机项目目录。' };
  }
  return delivery.save({ artifactId: input.artifactId.trim(), directory: input.directory });
}

/** The bound directory comes from the turn, never from tool arguments or the current UI. */
export function createTurnProjectArtifactDelivery(input: {
  directory?: string | null;
  delivery: AgentProjectArtifactDeliveryPort;
  text?: TextArtifactDeliveryPort;
  signal: AbortSignal;
}) {
  const { directory, delivery, text, signal } = input;
  const attempts = new Map<string, Promise<AgentProjectArtifactSaveResult>>();
  const save = (artifactId: string) => {
    if (!directory || signal.aborted) return null;
    const saved = attempts.get(artifactId) ?? saveAgentProjectArtifact({ artifactId, directory }, delivery).catch((): AgentProjectArtifactSaveResult => ({
      ok: false, errorCode: 'WRITE_FAILED', error: '无法确认文件是否存入项目，请检查项目目录。',
    }));
    attempts.set(artifactId, saved);
    return saved;
  };
  return {
    async saveArtifact(artifactId: string) {
      const result = await save(artifactId);
      return result ? result.ok ? { fileName: result.fileName } : { error: result.error } : null;
    },
    async file<T extends AgentGeneratedFile>(file: T): Promise<T> {
      if (!directory || signal.aborted || file.projectSaved || file.projectSaveError) return file;
      let artifact = file;
      if (!file.artifactId && typeof file.content === 'string' && text) {
        try {
          const stored = await text.save({ name: file.name, mimeType: file.mimeType, data: Buffer.from(file.content, file.encoding || 'utf8') }, signal);
          artifact = { ...file, artifactId: stored.id, downloadUrl: stored.downloadUrl };
        } catch {
          return { ...file, projectSaveError: '原文件仍可下载，项目保存未能完成。' };
        }
      }
      const result = artifact.artifactId ? await save(artifact.artifactId) : null;
      if (!result) return artifact;
      return result.ok
        ? { ...artifact, projectSaved: true, projectFileName: result.fileName }
        : { ...artifact, projectSaveError: result.error };
    },
    async image(artifactRef: string, storagePath?: string): Promise<AgentGeneratedFile | null> {
      const name = projectDeliveryImageName(artifactRef);
      if (!directory || signal.aborted || !name || !delivery.copyGeneratedImage) return null;
      const result = await delivery.copyGeneratedImage({ directory, artifactRef, storagePath }).catch(() => null);
      const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
      const mimeType = extension === 'jpg' ? 'image/jpeg' : extension === 'svg' ? 'image/svg+xml' : 'image/' + extension;
      const file = { name, mimeType, size: result?.ok ? result.size : 0, downloadUrl: artifactRef };
      return result?.ok ? { ...file, projectSaved: true, projectFileName: result.fileName }
        : { ...file, projectSaveError: result?.error || '无法确认图片的项目保存结果。' };
    },
    async localFile(file: AgentGeneratedFile, sourcePath: string, sourceRoot: string): Promise<AgentGeneratedFile> {
      if (!directory || signal.aborted || file.projectSaved || file.projectSaveError) return file;
      if (!delivery.copyGeneratedFile) return { ...file, projectSaveError: '当前项目保存通道不可用，原文件仍可下载。' };
      const result = await delivery.copyGeneratedFile({ directory, sourcePath, sourceRoot, name: file.name }).catch(() => null);
      return result?.ok
        ? { ...file, projectSaved: true, projectFileName: result.fileName }
        : { ...file, projectSaveError: result?.error || '原文件仍可下载，项目保存未能完成。' };
    },
  };
}
