import type { ChatTableExportInput } from '@/packages/contracts/artifact';
import { buildSpreadsheet } from '@/lib/artifacts/excel';

export function buildChatTableSpreadsheet({ columns, rows }: ChatTableExportInput) {
  return buildSpreadsheet({
    sheets: [{ name: '表格', columns: columns.map((header) => ({ header })), rows, autoFilter: false }],
  });
}
