import { projectExecutionExcluded } from '@/packages/agent-core/local-project-check';

export type ProjectTerminalFallbackGate = {
  executionAllowed: boolean;
  canvasExecution: boolean;
  projectSelected: boolean;
  actionNeedsTools: boolean;
};

export type ProjectTerminalPreferenceInput = {
  actionRequested: boolean;
  executionAllowed: boolean;
  projectSelected: boolean;
  terminalAvailable: boolean;
  requestText: string;
};

const PROJECT_INCIDENT = /(?:项目|仓库|服务|程序).{0,32}(?:启动不了|跑不起来|打不开|无法启动|启动失败|运行异常|报错|崩溃|闪退)/u;
const PROJECT_CODE_WORK_TERMS = /(?:代码|源码|源代码|编程|脚本|bug|构建|测试|lint|typecheck|npm|pnpm|yarn|vitest|jest|pytest|cargo|go test|\bpython(?:\d+(?:\.\d+)*)?\b|\bpip(?:\d+(?:\.\d+)*)?\b|requirements\.txt|pyproject\.toml|\bgit\s+(?:status|diff|log|show|branch|switch|checkout|add|commit|merge|rebase|stash|fetch|pull|push)\b|source\s*code|codebase|repository|repo|debug|build|\btests?\b)/iu;
const PROJECT_CODE_ACTION_TERMS = /(?:定位|修好|解决|诊断|检查|查看|浏览|读取|搜索|查找|分析|审查|排查|修复|修改|编辑|重构|编写|写入|新增|创建|删除|运行|执行|测试|构建|编译|安装|验证|格式化|启动|打包|对比|列出|打开|inspect|read|search|find|analy[sz]e|review|debug|fix|edit|refactor|write|create|delete|run|execute|test|build|compile|install|verify|format|start|package|compare|list|open)/iu;
const PROJECT_CODE_INFORMATION_QUESTION = /^\s*(?:(?:请问|如何|怎么|为什么|为何|说明|解释)|(?:please\s+)?(?:explain|describe|what(?:\s+is|\s+does)?|how(?:\s+do\s+i|\s+to)?|why|tell\s+me|i\s+want\s+to\s+know)\b|(?:please\s+)?(?:can|could)\s+you\s+(?:explain|describe|tell\s+me|show\s+me|help\s+me\s+understand)\b)/iu;
const REMOTE_REPOSITORY_DATA_REQUEST = /\b(?:github|gitlab|bitbucket)\b.{0,120}\b(?:issue|issues|pull\s+requests?|merge\s+requests?|releases?|workflows?|actions?)\b/iu;

export type ProjectCodeExecutionInput = {
  executionAllowed: boolean;
  projectSelected: boolean;
  requestText: string;
};

/** Identify an explicit local project-code action rather than a code-related question. */
export function isExecutableProjectCodeRequest(input: ProjectCodeExecutionInput): boolean {
  return input.executionAllowed
    && input.projectSelected
    && !projectExecutionExcluded(input.requestText)
    && !PROJECT_CODE_INFORMATION_QUESTION.test(input.requestText)
    && !REMOTE_REPOSITORY_DATA_REQUEST.test(input.requestText)
    && (PROJECT_INCIDENT.test(input.requestText)
      ? /排查|诊断|定位|检查|解决|修复|修好|帮我|分析/u.test(input.requestText)
      : PROJECT_CODE_WORK_TERMS.test(input.requestText) && PROJECT_CODE_ACTION_TERMS.test(input.requestText));
}

/** Prefer observed CLI work only for executable code tasks in a selected project. */
export function shouldPreferProjectTerminalForCodeWork(input: ProjectTerminalPreferenceInput): boolean {
  return input.actionRequested
    && input.terminalAvailable
    && isExecutableProjectCodeRequest(input);
}

/** Offer the local terminal only for tool-backed actions in an authorized project. */
export function shouldOfferProjectTerminalFallback(input: ProjectTerminalFallbackGate): boolean {
  return input.executionAllowed
    && !input.canvasExecution
    && input.projectSelected
    && input.actionNeedsTools;
}

export const PROJECT_TERMINAL_FALLBACK_INSTRUCTIONS = [
  '工具能力兜底：先检查本轮实际下发的工具 schema 和调用结果，不要凭记忆说平台没有能力。用户要求的插件/MCP 工具未连接、未下发或明确调用失败时，在当前已授权项目中用 project_terminal 盘点真实可用替代项：检查 package.json 的 scripts/dependencies、项目 node_modules/.bin，再用 Get-Command -All 或 where.exe 查本机 CLI；平台随包提供的工具也要按实际路径检查。若 PowerShell 执行策略阻止 .ps1 包装器，使用同一工具的 .cmd/.exe 入口（如 npm.cmd），不要修改执行策略。',
  '只使用已发现且与任务相符的工具或 CLI；本地 CLI 不能冒充需要远程账号、付费服务或外部提交的插件能力。project_terminal 在当前已授权项目的操作系统沙箱中运行：默认策略需要审批，完全访问只在授权有效且工具未被封锁时自动执行；普通命令默认断网，沙箱不可用不得降级宿主 Shell。',
  '若真实诊断显示 Node 模块缺失，且当前项目有 package.json 与只指向 https://registry.npmjs.org 的 package-lock.json，可用固定恢复命令自动安装：POSIX 为 `npm ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org/`，Windows 为 `npm.cmd ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org/`。不要改参数或把令牌放进命令；这个安装跳过所有生命周期脚本，只有这条固定命令可用恢复网络。锁文件含其他下载源或私有认证时不得安装；继续尝试无网络的本地方案，并如实说明阻塞点。',
  '命令失败后仅依据结构化、脱敏诊断调整方案；只有明确非零退出码且处于完全访问时，才可自动尝试一次不同命令。超时、取消、沙箱不可用或未知状态不得重试；不得重放原命令。完成后核对生成物或状态再汇报。',
].join('\n');
