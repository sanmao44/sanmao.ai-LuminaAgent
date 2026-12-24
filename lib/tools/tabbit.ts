import { defineTool } from './registry';

/**
 * Tabbit is a local browser-owned backend, not a Playwright Extension MCP
 * server. It is attached dynamically only for browser turns when the stable
 * Tabbit launcher is present.
 */
export const tabbitBrowserTool = defineTool({
  id: 'mcp:tabbit:browser',
  name: 'tabbit_browser',
  description: '使用 Tabbit 原生 CLI 控制用户的 Tabbit 浏览器。必须调用真实工具，不要输出伪造的工具调用或依赖 Playwright Extension。访问新网址时直接用 nodejs，Tabbit 会自动创建任务；操作已有标签页时先 diagnose 查看标签，再由 nodejs 通过 tabId/tabIds 认领并操作。每个新的 nodejs 程序使用新的 requestId，只有 receipt 查询同一次程序时才复用原 ID。readOnly 仅供 SANMAO 审批策略识别，不会作为 CLI 参数传递。脚本返回有界 JSON 结果，不要返回 Page、Locator、DOM 或无限文本。',
  schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['diagnose', 'claim', 'resume', 'nodejs', 'receipt', 'finish'] },
      task: { type: 'string', description: '简短可读的任务名，可包含空格；nodejs 会自动创建新任务；同一浏览器任务后续调用保持一致。diagnose 可省略 task 以查看当前浏览器标签页。' },
      requestId: { type: 'string', description: '每个新的 nodejs 程序使用唯一 ID；receipt 查询同一程序时复用该 ID。' },
      code: { type: 'string', description: 'nodejs 的 Browser-owned Playwright JavaScript，使用 page/context/pages()/tabbit helper，必须返回有界 JSON。' },
      readOnly: { type: 'boolean', description: '仅当脚本绝不会导航、聚焦、输入、点击或改变浏览器/网页状态时为 true。此字段只用于 SANMAO 审批策略，不会传给 Tabbit CLI。' },
      commentStage: { type: 'string', enum: ['prepare', 'fill', 'submit'], description: '评论/回复任务中的非只读脚本阶段：prepare 只导航或定位；fill 只填写目标文字；submit 只发送一次。只用于评论任务，readOnly=true 时省略。' },
      timeoutMs: { type: 'integer', minimum: 60000, maximum: 180000 },
      tabId: { type: 'integer', minimum: 1, description: '由 diagnose 返回的标签页 ID；可用于 claim 或 nodejs 初始认领。' },
      tabIds: { type: 'array', items: { type: 'integer', minimum: 1 }, maxItems: 20, description: '由 diagnose 返回的标签页 ID；nodejs 会通过 CLI 的 --claim 参数认领它们。' },
      groupId: { type: 'string', description: '由 diagnose 返回的标签组 ID；用于 claim 或 nodejs 初始认领。' },
      group: { type: 'boolean', description: 'nodejs 创建新标签页时按 Tabbit CLI 规则将其自动分组。' },
      discard: { type: 'boolean' },
    },
    required: ['action'],
  },
  permissions: ['process', 'network'],
  tags: ['tabbit', 'mcp'],
  source: 'mcp',
  risk: 'read',
  gating: () => true,
  mcp: {
    serverId: 'tabbit',
    serverName: 'Tabbit Browser',
    toolName: 'browser',
    // The approval layer classifies nodejs from its actual arguments. This
    // remains false so a mutating program cannot be remembered as harmless.
    readOnly: false,
    blocked: false,
  },
});
