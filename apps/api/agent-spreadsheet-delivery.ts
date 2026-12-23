import { randomUUID } from 'node:crypto';
import { spreadsheetGenerateTool } from '@/lib/tools/artifacts';
import type { OriginalTableWorkbook } from '@/packages/agent-core/spreadsheet-delivery';
import type { ArtifactDescriptor } from '@/packages/contracts/artifact';
import type { RuntimeObserver } from '@/packages/contracts/observability';
import type { AgentGeneratedFile } from '@/packages/contracts/agent';
import { generatedFileFromArtifact } from '@/packages/tool-runtime/artifact-capability';
import { ToolRuntime } from '@/packages/tool-runtime/runtime';
import { applicationJson, type AgentAssistantCheckpointInput } from './agent-application-contract';

export async function runAgentSpreadsheetDelivery(input: {
  workbook: OriginalTableWorkbook;
  generate: (workbook: OriginalTableWorkbook) => Promise<{ artifact: ArtifactDescriptor; warnings: string[] }>;
  signal: AbortSignal;
  observer: RuntimeObserver;
  runId: string | null;
  onProgress: () => void;
  deliverFile?: (file: AgentGeneratedFile) => Promise<AgentGeneratedFile>;
  checkpoint?: (completed: boolean, data: AgentAssistantCheckpointInput) => Promise<void>;
}) {
  const toolName = spreadsheetGenerateTool.name;
  const id = `${input.runId || randomUUID()}:${toolName}`;
  const activeTool = { toolCallId: id, toolName, replay: 'manual' as const };
  const delivery: { file?: ReturnType<typeof generatedFileFromArtifact> } = {};
  const runtime = new ToolRuntime({
    context: { fileGeneration: true, deliveryRequest: true, skillsEnabled: false, imageAllowed: false, mcpAdmin: false, canvas: false },
    extraTools: [spreadsheetGenerateTool],
    observer: input.observer,
    execute: async ({ call }) => {
      input.signal.throwIfAborted();
      const { artifact } = await input.generate(input.workbook);
      if (artifact.kind !== 'spreadsheet' || !artifact.id || !artifact.downloadUrl || !artifact.size) throw new Error('Excel artifact was not saved');
      delivery.file = generatedFileFromArtifact(artifact);
      return { results: [{ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: true, file: delivery.file }) }] };
    },
  });
  await input.checkpoint?.(false, { ...activeTool, phase: 'before_tool', outcome: 'not_started' });
  input.signal.throwIfAborted();
  input.onProgress();
  const result = await runtime.execute({ id, function: { name: toolName, arguments: JSON.stringify(input.workbook) } });
  input.signal.throwIfAborted();
  const file = result.failure ? undefined : delivery.file;
  await input.checkpoint?.(Boolean(file), { ...activeTool, phase: 'after_tool', outcome: file ? 'completed' : 'failed' });
  if (!file) {
    const error = '未能生成可下载的 Excel 文件。请检查原表是否过大或单元格内容是否超过限制，再重试。';
    return applicationJson({ ok: false, error, files: [] }, { status: 422, publicError: error });
  }
  return applicationJson({ ok: true, message: '已按原表逐行导出 Excel。可在下方预览或下载。', files: [input.deliverFile ? await input.deliverFile(file) : file], deliverable: 'TEXT' });
}
