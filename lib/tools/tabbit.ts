import { defineTool } from './registry';

/**
 * Tabbit is a local browser-owned backend, not a Playwright Extension MCP
 * server. It is attached dynamically only for browser turns when the stable
 * Tabbit launcher is present.
 */
export const tabbitBrowserTool = defineTool({
  id: 'mcp:tabbit:browser',
  name: 'tabbit_browser',
  description: '使用 Tabbit 原生 CLI 控制用户的 Tabbit 浏览器。必须调用真实工具，不要输出伪造的工具调用或依赖 Playwright Extension。访问新网址时直接使用 nodejs，它会自动创建任务和页面；操作已有标签页时先 diagnose 读取真实数字 tabId/groupId，再用 claim 获取所有权，或在 nodejs 中用 tabId/tabIds/groupId 一步 claim 并执行。恢复活跃任务用 resume(task)。每个新 nodejs 程序使用新的 requestId（可省略由 Tabbit 生成）；receipt 只读取原操作结果，不能重跑。只读脚本才设置 readOnly=true；脚本返回有界 JSON 结果，不要返回 Page、Locator、DOM 或无限文本。',
  schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['diagnose', 'claim', 'resume', 'nodejs', 'receipt', 'finish'] },
      task: { type: 'string', description: '简短可读的任务名，可包含空格；nodejs 和 claim 会自动创建任务；同一任务的调用保持一致。' },
      requestId: { type: 'string', description: '每个新的 nodejs 程序使用唯一 ID；可省略由 Tabbit 生成。receipt 查询同一程序时复用该 ID。' },
      code: { type: 'string', description: 'nodejs 的 Browser-owned Playwright JavaScript，使用 page/context/pages()/tabbit helper，必须返回有界 JSON。' },
      readOnly: { type: 'boolean', description: '仅当脚本绝不会导航、聚焦、输入、点击或改变浏览器/网页状态时为 true。' },
      commentStage: { type: 'string', enum: ['prepare', 'fill', 'submit'], description: '评论/回复任务中的非只读脚本阶段：prepare 只导航或定位；fill 只填写目标文字；submit 只发送一次。只用于评论任务，readOnly=true 时省略。' },
      timeoutMs: { type: 'integer', minimum: 1, maximum: 600000 },
      group: { type: 'boolean', description: '仅 nodejs 首次创建任务时启用，把任务新建的多个标签页自动分组。' },
      tabId: { type: 'integer', minimum: 1 },
      tabIds: { type: 'array', items: { type: 'integer', minimum: 1 }, maxItems: 20 },
      groupId: { type: 'integer', minimum: 1 },
      waitMs: { type: 'integer', minimum: 0, maximum: 200000, description: 'receipt 最多等待毫秒数；只等待原操作，不会重跑操作。' },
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
