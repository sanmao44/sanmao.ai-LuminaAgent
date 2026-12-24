import type { AgentToolStep } from '@/packages/contracts/agent-execution-step';

type ToolPresentationInput = {
  toolName: string;
  serverName?: string;
  catalogId?: string;
  args?: Record<string, unknown>;
  isMcp?: boolean;
};

const BROWSER_ACTIONS: Record<string, string> = {
  browser_navigate: '打开网页',
  browser_navigate_back: '返回上一页',
  browser_tabs: '管理浏览器标签页',
  browser_snapshot: '读取网页状态',
  browser_take_screenshot: '截取网页画面',
  browser_click: '点击网页元素',
  browser_type: '输入网页内容',
  browser_fill_form: '填写网页表单',
  browser_press_key: '操作网页键盘',
  browser_wait_for: '等待网页状态',
  browser_find: '查找网页内容',
  browser_evaluate: '检查网页脚本结果',
};

const TAB_ACTIONS: Record<string, string> = {
  new: '新建标签页',
  open: '打开标签页',
  close: '关闭标签页',
  select: '切换标签页',
  list: '读取标签页',
};

/** Fixed labels for tool history. Arguments, queries and page text stay out of receipts. */
export function describeAgentToolExecution(input: ToolPresentationInput): Pick<AgentToolStep, 'label' | 'executor' | 'service' | 'actionLabel'> {
  const toolName = input.toolName.split('__').at(-1) || input.toolName;
  const args = input.args || {};
  const browser = input.catalogId === 'playwright' || input.catalogId === 'tabbit'
    || toolName.startsWith('browser_') || toolName === 'tabbit_browser';
  if (browser) {
    let actionLabel = BROWSER_ACTIONS[toolName] || '执行浏览器操作';
    if (toolName === 'browser_tabs' && typeof args.action === 'string') {
      actionLabel = TAB_ACTIONS[args.action.toLowerCase()] || actionLabel;
    } else if (toolName === 'tabbit_browser') {
      actionLabel = args.action === 'nodejs'
        ? args.readOnly === true ? '读取网页状态' : '执行浏览器脚本'
        : '执行浏览器操作';
    }
    return { label: '浏览器操作', executor: 'browser', service: input.serverName || '网页浏览器', actionLabel };
  }
  if (toolName === 'web_search' || toolName === 'search_web') {
    return { label: '网页搜索', executor: 'web_search', service: input.serverName || '网页搜索服务', actionLabel: '搜索网页' };
  }
  if (toolName === 'project_files_write') {
    const actionLabel = args.operation === 'download' ? '下载文件到项目'
      : args.operation === 'create_tree' ? '创建项目文件树'
        : args.operation === 'edit' ? '编辑项目文件' : '创建项目文件';
    return { label: '项目文件操作', executor: 'tool', service: '当前项目', actionLabel };
  }
  if (input.isMcp) {
    return { label: '连接器调用', executor: 'mcp', service: input.serverName || 'MCP 服务', actionLabel: '执行已授权工具' };
  }
  return { label: '工具调用', executor: 'tool', actionLabel: '执行工具' };
}

export function agentToolResultSummary(input: {
  state: AgentToolStep['state'];
  outcome?: AgentToolStep['outcome'];
  executor?: AgentToolStep['executor'];
}) {
  if (input.outcome === 'approval') return '等待审批；操作尚未执行。';
  if (input.outcome === 'denied') return '权限策略阻止了操作；未执行。';
  if (input.outcome === 'stalled') return '未能确认工具执行结果；结果已回传 Agent。';
  if (input.state === 'running') return '正在执行。';
  if (input.state === 'cancelled') return '执行已取消。';
  if (input.state === 'failed' || input.state === 'timed_out') return '工具执行失败；错误回执已回传 Agent。';
  return input.executor === 'browser'
    ? '浏览器结果已回传 Agent，供后续步骤继续处理。'
    : input.executor === 'web_search'
      ? '搜索来源已回传 Agent，供回答使用。'
      : '工具结果已回传 Agent，供后续步骤继续处理。';
}
