import type {
  AgentProjectArtifactDeliveryPort,
  AgentProjectArtifactSaveInput,
  AgentProjectArtifactSaveResult,
} from '@/packages/contracts/project-artifact';
import type { AgentGeneratedFile } from '@/packages/contracts/agent';
import type { ArtifactDescriptor } from '@/packages/contracts/artifact';
import type { AgentProjectFilesystemPort } from '@/packages/contracts/project-filesystem';
import { sanitizeArtifactFileName } from '@/lib/artifacts/sanitize';
import { isValidArtifactId, type TextArtifactDeliveryPort } from '@/packages/contracts/artifact';
import { projectDeliveryImageName } from '@/packages/contracts/project-artifact';
import { isAgentProjectDirectory } from '@/packages/contracts/project-command';

export function observeProjectTreeDeliveryReceipts(input: {
  evidence: { projectPath?: string; verifiedTerminalAfterWrite: boolean };
  calls: readonly { id?: string; function?: { name?: string } }[];
  results: readonly { tool_call_id?: string; content?: unknown }[];
  writeToolName: string;
  terminalToolName: string;
}) {
  for (const call of input.calls) {
    if (!call.id || !call.function?.name) continue;
    const receipts = input.results.filter((result) => result.tool_call_id === call.id);
    if (receipts.length !== 1) continue;
    let receipt: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(String(receipts[0].content || ''));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      receipt = parsed as Record<string, unknown>;
    } catch { continue; }
    if (call.function.name === input.writeToolName) {
      if (receipt.ok !== true) continue;
      if (receipt.operation === 'create_tree' && receipt.verified === true
        && typeof receipt.path === 'string' && Array.isArray(receipt.createdFiles) && receipt.createdFiles.length > 0) {
        input.evidence.projectPath = receipt.path;
        input.evidence.verifiedTerminalAfterWrite = false;
      } else if (input.evidence.projectPath) {
        input.evidence.verifiedTerminalAfterWrite = false;
      }
      continue;
    }
    if (call.function.name === input.terminalToolName && input.evidence.projectPath) {
      input.evidence.verifiedTerminalAfterWrite = receipt.ok === true && receipt.exitCode === 0
        && receipt.background !== true && receipt.timedOut !== true && receipt.cancelled !== true;
    }
  }
}

export async function createProjectTreeArchive(input: {
  directory: string;
  projectPath: string;
  filesystem: AgentProjectFilesystemPort;
  signal: AbortSignal;
  generate: (
    request: { filename: string; entries: readonly { name: string; data: Uint8Array }[] },
    store: undefined,
    options: { preservePaths: true },
  ) => Promise<{ artifact: ArtifactDescriptor }>;
}): Promise<AgentGeneratedFile> {
  if (!filesystemCollectorAvailable(input.filesystem)) throw new Error('项目文件读取能力不可用，未创建 ZIP 交付包。');
  const collected = await input.filesystem.collectArtifactFiles({
    directory: input.directory, path: input.projectPath, signal: input.signal,
  });
  if (!collected.ok) throw new Error(collected.error || '项目文件读取失败，未创建 ZIP 交付包。');
  const projectName = sanitizeArtifactFileName(collected.path.split('/').at(-1), 'project');
  const generated = await input.generate({
    filename: `${projectName}-项目交付包.zip`,
    entries: collected.files.map((file) => ({ name: file.path, data: file.data })),
  }, undefined, { preservePaths: true });
  return {
    name: generated.artifact.name,
    mimeType: generated.artifact.mimeType,
    size: generated.artifact.size,
    artifactId: generated.artifact.id,
    downloadUrl: generated.artifact.downloadUrl,
  };
}

function filesystemCollectorAvailable(filesystem: AgentProjectFilesystemPort): filesystem is AgentProjectFilesystemPort & Required<Pick<AgentProjectFilesystemPort, 'collectArtifactFiles'>> {
  return typeof filesystem.collectArtifactFiles === 'function';
}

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
