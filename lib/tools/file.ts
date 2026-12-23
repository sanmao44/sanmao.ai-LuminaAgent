import { TEXT_FILE_MAX_PER_CALL, TEXT_FILE_VERIFY_TOOL } from '../../packages/contracts/artifact';
import { defineTool, nativeToolId, TOOL_GATE } from './registry';

export const fileGenerateTool = defineTool({
  id: nativeToolId('file_generate'),
  risk: 'write',
  name: 'file_generate',
  description: '只用于文本/代码类文件：Markdown、TXT、JSON、CSV、HTML、CSS、SVG、XML、YAML、代码。Word/Excel/PPT/ZIP 必须用专用工具，不允许把 Office 或 ZIP 内容编码成 base64 塞进来。onFailure：只补失败文件；成功后逐份调用 file_verify，未核验不得声称已交付。',
  permissions: ['artifact:write'],
  tags: ['file'],
  source: 'native',
  gating: TOOL_GATE.file,
  schema: {
    type: 'object', properties: {
      files: {
        type: 'array', maxItems: TEXT_FILE_MAX_PER_CALL, items: {
          type: 'object', properties: {
            filename: { type: 'string' },
            mimeType: { type: 'string' },
            encoding: { type: 'string', enum: ['utf8', 'base64'] },
            content: { type: 'string' },
          }, required: ['filename', 'content'],
        },
      },
    }, required: ['files'],
  },
});

// Request-local registration: ordinary file generation has no read-back tool.
export const fileVerifyTool = defineTool({
  id: nativeToolId(TEXT_FILE_VERIFY_TOOL),
  name: TEXT_FILE_VERIFY_TOOL,
  description: '从产物仓库读回并逐字节校验本轮生成的一份文本文件。filename 必须使用 file_generate 回执中的文件名。每份文件单独核验。',
  permissions: ['artifact:read'],
  tags: ['file'],
  source: 'native',
  risk: 'read',
  gating: TOOL_GATE.file,
  schema: { type: 'object', properties: { filename: { type: 'string' } }, required: ['filename'] },
});
