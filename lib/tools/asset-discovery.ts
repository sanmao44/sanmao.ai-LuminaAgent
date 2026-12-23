import { defineTool, nativeToolId, TOOL_GATE } from './registry';

export const assetDiscoveryTool = defineTool({
  id: nativeToolId('asset_discovery'),
  name: 'asset_discovery',
  description: '只读盘点用户已授权的素材目录。自动识别可用图片和视频，按 selected、excluded、unknown 返回每个文件的路径、基础元数据、实测理由和排除证据；不会生成、修改、上传或删除文件。directory 可省略，只有一个授权目录时会自动使用它。',
  permissions: ['fs:read'],
  tags: ['file'],
  source: 'native',
  risk: 'read',
  gating: TOOL_GATE.assetDiscovery,
  schema: {
    type: 'object',
    properties: {
      directory: { type: 'string', minLength: 1, description: '已授权素材目录的绝对路径；省略时由运行时从唯一授权目录推断。' },
    },
    additionalProperties: false,
  },
});
