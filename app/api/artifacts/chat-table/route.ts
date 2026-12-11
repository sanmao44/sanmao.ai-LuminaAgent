import { z } from 'zod';
import { buildChatTableSpreadsheet } from '@/apps/api/chat-table-export';
import { MultipartBodyTooLargeError, readBoundedMultipartFormData } from '@/apps/api/multipart-upload-http';
import { contentDisposition } from '@/lib/artifacts/download';
import { SPREADSHEET_MAX_CELL_CHARS, SPREADSHEET_MAX_CELLS, SPREADSHEET_MAX_COLUMNS, SPREADSHEET_MAX_ROWS_PER_SHEET } from '@/lib/artifacts/limits';
import { ARTIFACT_MIME_TYPES } from '@/lib/artifacts/types';
import { isTrustedAppRequest } from '@/lib/auth';
import { CHAT_TABLE_XLSX_FILENAME, type ChatTableExportInput } from '@/packages/contracts/artifact';

export const runtime = 'nodejs';

const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const cell = z.string().max(SPREADSHEET_MAX_CELL_CHARS);
const tableInput = z.object({
  columns: z.array(cell).min(1).max(SPREADSHEET_MAX_COLUMNS),
  rows: z.array(z.array(cell).max(SPREADSHEET_MAX_COLUMNS)).max(SPREADSHEET_MAX_ROWS_PER_SHEET),
}).refine(({ columns, rows }) => rows.length * columns.length <= SPREADSHEET_MAX_CELLS
  && rows.every((row) => row.length === columns.length));

export async function POST(request: Request) {
  if (!isTrustedAppRequest(request)) return new Response(null, { status: 401 });

  let input: ChatTableExportInput;
  try {
    const form = await readBoundedMultipartFormData(request, MAX_REQUEST_BYTES);
    const table = form.get('table');
    if (typeof table !== 'string') return new Response(null, { status: 400 });
    input = tableInput.parse(JSON.parse(table));
  } catch (error) {
    return new Response(null, { status: error instanceof MultipartBodyTooLargeError ? 413 : 400 });
  }

  try {
    const { buffer } = await buildChatTableSpreadsheet(input);
    if (!buffer.length) return new Response(null, { status: 422 });
    return new Response(new Uint8Array(buffer), { headers: {
      'Content-Type': ARTIFACT_MIME_TYPES.spreadsheet,
      'Content-Length': String(buffer.length),
      'Content-Disposition': contentDisposition(CHAT_TABLE_XLSX_FILENAME),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    } });
  } catch {
    return new Response(null, { status: 422 });
  }
}
