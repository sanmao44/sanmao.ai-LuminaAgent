import { defineTool, nativeToolId, TOOL_GATE } from './registry';

export const fileDownloadTool = defineTool({
  id: nativeToolId('file_download'),
  name: 'file_download',
  description: '把用户明确提供的公开 HTTP/HTTPS 文件链接真实下载到产物仓库，并返回文件、大小、SHA-256 和可下载地址；如果当前 AgentRun 已绑定可写项目，执行层会自动复制到项目。适用于 PDF、ZIP、图片、安装包、源码压缩包和普通文件，不适用于视频站点页面。必须真实调用，不能只返回手动下载命令。',
  permissions: ['network', 'artifact:write'],
  tags: ['file'],
  source: 'native',
  risk: 'write',
  gating: TOOL_GATE.fileDownload,
  schema: {
    type: 'object',
    properties: {
      url: { type: 'string', format: 'uri', description: '公开 HTTP 或 HTTPS 文件地址' },
      filename: { type: 'string', maxLength: 160, description: '可选的保存文件名；默认从响应头或 URL 推断' },
    },
    required: ['url'],
    additionalProperties: false,
  },
});

