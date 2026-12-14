import { randomUUID } from 'node:crypto';
import { applicationJson } from '@/apps/api/agent-application-contract';
import { collectOfficePdfSources, selectOfficePdfSources } from '@/packages/agent-core/office-pdf';
import { OFFICE_PDF_EXPORT_TOOL, OFFICE_PDF_SOURCE_LIMIT, type OfficePdfExportPort, type OfficePdfExportProgress, type OfficePdfExportResult } from '@/packages/contracts/artifact';
import type { RuntimeObserver } from '@/packages/contracts/observability';
import type { AgentGeneratedFile } from '@/packages/contracts/agent';
import { generatedFileFromArtifact } from '@/packages/tool-runtime/artifact-capability';
import { ToolRuntime } from '@/packages/tool-runtime/runtime';
import { officePdfExportTool } from '@/lib/tools/artifacts';
import type { AgentAssistantCheckpointInput } from './agent-application-contract';

export async function runAgentOfficePdfExport(input: {
  target: string;
  submittedSources: unknown;
  messages: ReadonlyArray<{ files?: readonly unknown[] }>;
  exportPdf: OfficePdfExportPort;
  signal: AbortSignal;
  observer: RuntimeObserver;
  runId: string | null;
  onProgress: (progress?: OfficePdfExportProgress) => void;
  deliverFile?: (file: AgentGeneratedFile) => Promise<AgentGeneratedFile>;
  checkpoint?: (completed: boolean, data: AgentAssistantCheckpointInput) => Promise<void>;
}) {
  const submitted = Array.isArray(input.submittedSources) ? input.submittedSources.slice(0, OFFICE_PDF_SOURCE_LIMIT) : [];
  const sources = collectOfficePdfSources([...submitted, ...input.messages.slice().reverse().flatMap((message) => message.files || [])]);
  const matches = selectOfficePdfSources(input.target, sources);
  if (matches.length !== 1) {
    const requested = input.target ? '没找到符合指令的 Office 文件。' : '这段对话里没有可用的 Office 文件卡片。';
    const names = [...new Set((matches.length ? matches : sources).map(({ name }) => name))].slice(0, 6);
    const listed = names.map((name) => `\`${name.replaceAll('`', '’')}\``).join('、');
    const message = matches.length > 1
      ? `找到多份符合的文件：${listed}。请发送「把《完整文件名》转成 PDF」。如果文件同名，暂不能安全区分，请先用不同文件名重新生成目标文件。`
      : sources.length
        ? `${requested} 当前可用：${listed}。请发送「把《完整文件名》转成 PDF」。`
        : `${requested} 目前只能转换 SANMAO.AI 在本对话里生成的 DOCX、XLSX 或 PPTX 文件卡片。`;
    return applicationJson({ message, files: [], deliverable: 'TEXT' });
  }

  const { artifactId } = matches[0];
  const id = `${input.runId || randomUUID()}:${OFFICE_PDF_EXPORT_TOOL}`;
  const activeTool = { toolCallId: id, toolName: OFFICE_PDF_EXPORT_TOOL, replay: 'manual' as const };
  const invocation: { outcome?: OfficePdfExportResult } = {};
  const runtime = new ToolRuntime({
    context: { fileGeneration: false, deliveryRequest: false, skillsEnabled: false, imageAllowed: false, mcpAdmin: false, canvas: false },
    extraTools: [officePdfExportTool],
    observer: input.observer,
    authorize: ({ args }) => args.artifactId === artifactId && Object.keys(args).length === 1
      ? 'allow' : { deny: '只能导出本轮选定的 Office 文件。' },
    execute: async ({ call }) => {
      invocation.outcome = await input.exportPdf({ artifactId }, input.signal, input.onProgress);
      return { results: [{ role: 'tool', tool_call_id: call.id, content: JSON.stringify(invocation.outcome) }] };
    },
  });
  await input.checkpoint?.(false, { ...activeTool, phase: 'before_tool', outcome: 'not_started' });
  input.signal.throwIfAborted();
  input.onProgress();
  await runtime.execute({ id, function: { name: OFFICE_PDF_EXPORT_TOOL, arguments: JSON.stringify({ artifactId }) } });
  input.signal.throwIfAborted();
  const result = invocation.outcome;
  await input.checkpoint?.(result?.ok === true, { ...activeTool, phase: 'after_tool', outcome: result?.ok ? 'completed' : 'failed' });
  if (result?.ok === false && result.errorCode === 'CAPABILITY_MISSING') {
    const publicError = result.error || 'SANMAO.AI 未能自动准备本机 PDF 转换组件。检查网络后重试即可，无需手动下载。';
    return applicationJson({ error: publicError, errorCode: result.errorCode, files: [] }, { status: 503, publicError });
  }
  if (!result?.ok) {
    return applicationJson({
      error: result?.error || 'Office PDF 导出失败，未交付文件。', errorCode: result?.errorCode, files: [],
    }, { status: 422 });
  }
  const file = generatedFileFromArtifact(result.artifact);
  return applicationJson({
    message: result.warnings.length
      ? 'PDF 已导出。转换引擎有提示，请预览核对排版。'
      : 'PDF 已导出，可以在下方预览或下载。',
    files: [input.deliverFile ? await input.deliverFile(file) : file],
    deliverable: 'TEXT',
  });
}
