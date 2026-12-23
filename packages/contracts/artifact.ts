export type ArtifactKind = 'document' | 'spreadsheet' | 'presentation' | 'archive' | 'file';
export type ArtifactDescriptor = {
  id: string;
  kind: ArtifactKind;
  name: string;
  mimeType: string;
  size: number;
  downloadUrl: string;
  createdAt: number;
};

/** Tool inputs remain schema-shaped records at the runtime boundary. */
export type DocumentInput = Record<string, unknown>;
export type SpreadsheetInput = Record<string, unknown>;
export type PresentationInput = Record<string, unknown>;

export const CHAT_TABLE_XLSX_FILENAME = 'SANMAO-表格.xlsx';
export type ChatTableRichTextRun = { text: string; bold?: boolean; italic?: boolean; code?: boolean };
export type ChatTableCell = string | { richText: ChatTableRichTextRun[] };
export type ChatTableExportInput = { columns: string[]; rows: ChatTableCell[][] };

export const TEXT_FILE_MAX_PER_CALL = 8;
export const TEXT_FILE_VERIFY_TOOL = 'file_verify';

/** Text delivery may verify only the artifact IDs produced by the current run. */
export type TextArtifactDeliveryPort = {
  save(input: { name: string; mimeType: string; data: Uint8Array }, signal: AbortSignal): Promise<ArtifactDescriptor>;
  read(id: string, expectedSize: number, signal: AbortSignal): Promise<Uint8Array | null>;
};


export const OFFICE_PDF_EXPORT_TOOL = 'office_pdf_export';
export const OFFICE_PDF_SOURCE_LIMIT = 40;

const ARTIFACT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function isValidArtifactId(value: unknown): value is string {
  return typeof value === 'string' && ARTIFACT_ID_PATTERN.test(value.trim());
}

/** A bounded projection of file cards, not proof of server-side ownership. */
export type OfficePdfSource = { artifactId: string; name: string };

/** An existing SANMAO Office artifact is the only input to this capability. */
export type OfficePdfExportInput = { artifactId: string };

export type OfficePdfExportResult =
  | {
      ok: true;
      artifact: ArtifactDescriptor;
      backend: { name: 'LibreOffice'; version: string };
      durationMs: number;
      warnings: readonly string[];
    }
  | {
      ok: false;
      errorCode: 'CAPABILITY_MISSING' | 'OFFICE_ARTIFACT_UNAVAILABLE' | 'OFFICE_FORMAT_UNSUPPORTED'
        | 'OFFICE_INPUT_INVALID' | 'PROCESS_START_FAILED' | 'COMMAND_TIMEOUT' | 'OFFICE_CONVERSION_FAILED'
        | 'OFFICE_OUTPUT_INVALID' | 'OFFICE_STORAGE_FAILED';
      error: string;
      durationMs: number;
      exitCode?: number;
    };

export type OfficePdfExportProgress = {
  stage: 'checking' | 'downloading' | 'installing' | 'converting';
  downloadedBytes?: number;
  totalBytes?: number;
};

export type OfficePdfExportPort = (
  input: OfficePdfExportInput,
  signal: AbortSignal,
  onProgress?: (progress: OfficePdfExportProgress) => void,
) => Promise<OfficePdfExportResult>;
