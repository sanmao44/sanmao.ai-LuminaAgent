import {
  AGENT_PROJECT_FILE_MAX_BYTES,
  AGENT_PROJECT_FILE_MAX_LIST_ENTRIES,
  AGENT_PROJECT_FILE_MAX_READ_LINES,
  AGENT_PROJECT_TREE_MAX_FILES,
  AGENT_PROJECT_TREE_MAX_TOTAL_BYTES,
} from '@/packages/contracts/project-filesystem';
import { defineTool, nativeToolId, TOOL_GATE } from './registry';

export const projectFilesReadTool = defineTool({
  id: nativeToolId('project_files_read'),
  name: 'project_files_read',
  description: '在本轮已授权的项目目录中列出文件、读取文本文件或搜索源码。path 必须是相对于当前项目的路径；省略时使用项目根目录。不能访问项目外文件、私钥或敏感配置。返回内容是真实本地读取结果。',
  permissions: ['fs:read'],
  tags: ['project-filesystem'],
  source: 'native',
  risk: 'read',
  gating: TOOL_GATE.projectFilesystemRead,
  schema: {
    type: 'object',
    properties: {
      operation: { type: 'string', enum: ['list', 'read', 'search'] },
      path: { type: 'string', maxLength: 1_024, description: '项目内相对路径；省略时使用项目根目录。' },
      query: { type: 'string', maxLength: 120, description: 'search 操作使用的单行字面文本。' },
      startLine: { type: 'integer', minimum: 1 },
      maxLines: { type: 'integer', minimum: 1, maximum: AGENT_PROJECT_FILE_MAX_READ_LINES },
      maxEntries: { type: 'integer', minimum: 1, maximum: AGENT_PROJECT_FILE_MAX_LIST_ENTRIES },
    },
    required: ['operation'],
    additionalProperties: false,
  },
});

export const projectFilesWriteTool = defineTool({
  id: nativeToolId('project_files_write'),
  name: 'project_files_write',
  description: '在本轮已授权且允许写入的项目目录中创建新文本文件、一次创建完整的多文件项目目录树，或按精确原文替换已有文本。path 必须是项目内相对路径。创建操作不会覆盖已有文件；多文件目录重名时自动选择未占用名称；写入后读回校验。不要把二进制文件伪装成文本。',
  permissions: ['fs:write'],
  tags: ['project-filesystem'],
  source: 'native',
  risk: 'write',
  gating: TOOL_GATE.projectFilesystemWrite,
  schema: {
    type: 'object',
    properties: {
      operation: { type: 'string', enum: ['create', 'create_tree', 'edit'] },
      path: { type: 'string', minLength: 1, maxLength: 1_024 },
      content: { type: 'string', maxLength: AGENT_PROJECT_FILE_MAX_BYTES },
      files: {
        type: 'array', minItems: 1, maxItems: AGENT_PROJECT_TREE_MAX_FILES,
        items: {
          type: 'object',
          properties: {
            path: { type: 'string', minLength: 1, maxLength: 1_024, description: '相对于新建项目文件夹的文件路径，可包含子目录。' },
            content: { type: 'string', maxLength: AGENT_PROJECT_FILE_MAX_BYTES },
          },
          required: ['path', 'content'],
          additionalProperties: false,
        },
        description: `完整文本文件树；最多 ${AGENT_PROJECT_TREE_MAX_FILES} 个文件、总大小不超过 ${AGENT_PROJECT_TREE_MAX_TOTAL_BYTES} 字节。`,
      },
      edits: {
        type: 'array', minItems: 1, maxItems: 100,
        items: {
          type: 'object',
          properties: {
            oldText: { type: 'string', minLength: 1, maxLength: AGENT_PROJECT_FILE_MAX_BYTES },
            newText: { type: 'string', maxLength: AGENT_PROJECT_FILE_MAX_BYTES },
          },
          required: ['oldText', 'newText'],
          additionalProperties: false,
        },
      },
    },
    required: ['operation', 'path'],
    additionalProperties: false,
  },
});
