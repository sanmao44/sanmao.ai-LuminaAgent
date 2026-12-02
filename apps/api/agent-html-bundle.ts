import type { AgentApplicationInfrastructure } from './agent-composition';
import type { GeneratedFile } from './agent-stream';

/** Package the already-validated, standalone HTML from the direct file lane. */
export async function packageAgentHtml(
  file: GeneratedFile,
  generateArchive: AgentApplicationInfrastructure['artifacts']['generateArchiveArtifact'],
): Promise<GeneratedFile> {
  if (!file.content?.trim() || file.encoding === 'base64' || !/\.html?$/i.test(file.name)) {
    throw new Error('没有可打包的 HTML 正文');
  }
  const { artifact, warnings } = await generateArchive({
    filename: `${file.name.replace(/\.html?$/i, '')}-交付包.zip`,
    entries: [{ name: file.name, data: new TextEncoder().encode(file.content) }],
  });
  if (warnings.length) throw new Error('ZIP 中的文件不完整');
  if (!artifact?.id || !artifact.downloadUrl || !Number.isFinite(artifact.size) || artifact.size <= 0) throw new Error('ZIP 生成后未返回有效文件');
  return {
    name: artifact.name,
    mimeType: artifact.mimeType,
    size: artifact.size,
    artifactId: artifact.id,
    downloadUrl: artifact.downloadUrl,
  };
}
