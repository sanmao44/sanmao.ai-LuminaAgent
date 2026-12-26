import { readFile } from 'node:fs/promises';
import { ARCHIVE_MAX_ENTRIES } from './limits';
import { isValidArtifactId } from './sanitize';
import { artifactStore, type ArtifactStore } from './storage';
import { ARTIFACT_MIME_TYPES, type ArtifactGeneration } from './types';
import { buildSpreadsheet, resolveSpreadsheetFileName, type SpreadsheetInput } from './excel';
import { buildPresentation, resolvePresentationFileName, type PresentationInput } from './powerpoint';
import { buildWordDocument, resolveDocumentFileName, type DocumentInput } from './word';
import { buildZipArchive, resolveArchiveFileName, type ArchiveEntryInput, type BuildZipArchiveOptions } from './archive';
import { exportOfficeArtifactToPdf } from './office-pdf';
import type { ArtifactGenerateOptions, ArtifactImageInput } from './images';

export type * from './types';
export type { DocumentInput, DocumentSectionInput, DocumentTableInput } from './word';
export type { SpreadsheetInput, SpreadsheetSheetInput, SpreadsheetColumnInput, SpreadsheetColumnTotal, SpreadsheetColumnHighlight } from './excel';
export type { PresentationInput, PresentationSlideInput, PresentationChartInput } from './powerpoint';
export type { ArchiveEntryInput, BuildZipArchiveOptions } from './archive';
export type { ArtifactImageInput, ArtifactImage, ArtifactGenerateOptions } from './images';
export { artifactStore, createArtifactStore, readArtifactBytes } from './storage';
export { buildZipArchive, resolveArchiveFileName } from './archive';
export { buildWordDocument, markdownToSections, parseMarkdownBlocks, resolveDocumentFileName } from './word';
export { buildSpreadsheet, resolveSpreadsheetFileName } from './excel';
export { buildPresentation, markdownToSlides, resolvePresentationFileName } from './powerpoint';
export { exportOfficeArtifactToPdf } from './office-pdf';
export { ARTIFACT_EXTENSIONS, ARTIFACT_MIME_TYPES, artifactDownloadUrl } from './types';
export { isValidArtifactId, sanitizeArchiveEntryName, sanitizeArtifactFileName } from './sanitize';
export { readArchiveEntries, readArchiveText } from './validate';

async function persist(store: ArtifactStore, kind: keyof typeof ARTIFACT_MIME_TYPES, name: string, build: { buffer: Buffer; warnings: string[] }): Promise<ArtifactGeneration> {
  const artifact = await store.save({ kind, name, data: build.buffer, mimeType: ARTIFACT_MIME_TYPES[kind] });
  return { artifact, warnings: build.warnings };
}

export async function generateDocumentArtifact(input: DocumentInput, store: ArtifactStore = artifactStore, options: ArtifactGenerateOptions = {}) {
  return persist(store, 'document', resolveDocumentFileName(input.filename), await buildWordDocument(input, options));
}

export async function generateSpreadsheetArtifact(input: SpreadsheetInput, store: ArtifactStore = artifactStore) {
  return persist(store, 'spreadsheet', resolveSpreadsheetFileName(input.filename), await buildSpreadsheet(input));
}

export async function generatePresentationArtifact(input: PresentationInput, store: ArtifactStore = artifactStore, options: ArtifactGenerateOptions = {}) {
  return persist(store, 'presentation', resolvePresentationFileName(input.filename), await buildPresentation(input, options));
}

export async function generateArchiveArtifact(
  input: { filename?: unknown; entries: readonly ArchiveEntryInput[] },
  store: ArtifactStore = artifactStore,
  options: BuildZipArchiveOptions = {},
) {
  return persist(store, 'archive', resolveArchiveFileName(input.filename), buildZipArchive(input.entries, options));
}

/** 按 id 收集要打包的文件内容；模型无法指定任意磁盘路径。 */
export async function collectArchiveEntries(ids: readonly string[], store: ArtifactStore = artifactStore) {
  if (ids.some((id) => !isValidArtifactId(id))) throw new Error('存在无效的文件 ID，已取消打包');
  const unique = [...new Set(ids.map((id) => id.trim()))];
  if (unique.length > ARCHIVE_MAX_ENTRIES) throw new Error(`打包文件超过 ${ARCHIVE_MAX_ENTRIES} 个上限，请拆分后重新打包`);
  const stored = await store.list(unique);
  const entries: ArchiveEntryInput[] = [];
  const foundIds = new Set(stored.map((item) => item.descriptor.id));
  const missing: string[] = unique.filter((id) => !foundIds.has(id));
  for (const item of stored) {
    try {
      entries.push({ name: item.descriptor.name, data: new Uint8Array(await readFile(item.filePath)) });
    } catch {
      missing.push(item.descriptor.name);
    }
  }
  return { entries, missing, found: stored.length };
}
