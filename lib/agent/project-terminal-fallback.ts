import { projectExecutionExcluded } from '@/packages/agent-core/local-project-check';
import { isSoftwareProjectBuildRequest } from '@/packages/agent-core/software-project-request';
import { isAgentSelectedProjectCodeWorkRequest, isWorkModeProjectIncident } from '@/packages/agent-core/interaction-mode';
import type { AgentInteractionMode } from '@/packages/contracts/planning';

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
const PROJECT_CODE_WORK_TERMS = /(?:代码|源码|源代码|编程|脚本|bug|构建|测试|lint|typecheck|npm|pnpm|yarn|vitest|jest|pytest|cargo|dotnet|\bgo\s+(?:test|run|build|vet|list|fmt|mod)\b|\bpython(?:\d+(?:\.\d+)*)?\b|\bpip(?:\d+(?:\.\d+)*)?\b|requirements\.txt|pyproject\.toml|\bgit\s+(?:status|diff|log|show|branch|switch|checkout|add|commit|merge|rebase|stash|fetch|pull|push)\b|source\s*code|codebase|repository|repo|debug|build|\btests?\b)/iu;
const PROJECT_CODE_ACTION_TERMS = /(?:定位|修好|解决|诊断|检查|查看|浏览|读取|搜索|查找|分析|审查|排查|修复|修改|编辑|重构|编写|写入|新增|创建|删除|运行|执行|测试|构建|编译|安装|验证|格式化|启动|打包|对比|列出|打开|inspect|read|search|find|analy[sz]e|review|debug|fix|edit|refactor|write|create|delete|run|execute|test|build|compile|install|verify|format|start|package|compare|list|open)/iu;
const PROJECT_CODE_INFORMATION_QUESTION = /^\s*(?:(?:请问|如何|怎么|为什么|为何|说明|解释)|(?:please\s+)?(?:explain|describe|what(?:\s+is|\s+does)?|how(?:\s+do\s+i|\s+to)?|why|tell\s+me|i\s+want\s+to\s+know)\b|(?:please\s+)?(?:can|could)\s+you\s+(?:explain|describe|tell\s+me|show\s+me|help\s+me\s+understand)\b)/iu;
const REMOTE_REPOSITORY_DATA_REQUEST = /\b(?:github|gitlab|bitbucket)\b.{0,120}\b(?:issue|issues|pull\s+requests?|merge\s+requests?|releases?|workflows?|actions?)\b/iu;

export type ProjectCodeExecutionInput = {
  executionAllowed: boolean;
  projectSelected: boolean;
  projectWritable?: boolean;
  interactionMode?: AgentInteractionMode;
  requestText: string;
};

/** Identify an explicit local project-code action rather than a code-related question. */
export function isExecutableProjectCodeRequest(input: ProjectCodeExecutionInput): boolean {
  const softwareBuildRequest = isSoftwareProjectBuildRequest(input.requestText);
  const workModeIncident = input.interactionMode === 'work' && input.projectWritable === true && isWorkModeProjectIncident(input.requestText);
  const selectedProjectCodeWork = isAgentSelectedProjectCodeWorkRequest({
    instruction: input.requestText,
    interactionMode: input.interactionMode || 'auto',
    projectWritable: input.projectWritable === true,
  });
  return input.executionAllowed
    && input.projectSelected
    && input.interactionMode !== 'conversation'
    && (!softwareBuildRequest || input.projectWritable !== false)
    && !projectExecutionExcluded(input.requestText)
    && !PROJECT_CODE_INFORMATION_QUESTION.test(input.requestText)
    && !REMOTE_REPOSITORY_DATA_REQUEST.test(input.requestText)
    && (softwareBuildRequest || workModeIncident || selectedProjectCodeWork
      || (PROJECT_INCIDENT.test(input.requestText)
        ? /排查|诊断|定位|检查|解决|修复|修好|帮我|分析/u.test(input.requestText)
        : PROJECT_CODE_WORK_TERMS.test(input.requestText) && PROJECT_CODE_ACTION_TERMS.test(input.requestText)));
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
  '环境决策：软件或工具任务开始时先运行平台提供的只读项目探测，读取 PATH 上真实可用的 FFmpeg、ffprobe、Pandoc、LibreOffice 和项目脚本；禁止询问用户是否已安装。缺失时先使用平台支持的受控运行时准备和锁文件恢复；必要时依照当前授权和审批策略通过可信来源安装，安装后必须实测。若无法安全安装，继续用可运行替代方案完成核心交付，并指出剩余的具体限制，不得只回复做不了。',
  '只使用已发现且与任务相符的工具或 CLI；本地 CLI 不能冒充需要远程账号、付费服务或外部提交的插件能力。project_terminal 在当前已授权项目的操作系统沙箱中运行：默认策略需要审批，完全访问只在授权有效且工具未被封锁时自动执行；普通命令默认断网，沙箱不可用不得降级宿主 Shell。',
  '若真实诊断显示 Node 模块缺失，只有锁文件和来源配置都可验证时才自动恢复。npm 项目需要 package-lock.json 且所有包只来自 https://registry.npmjs.org，可用固定 npm ci 恢复；pnpm 项目需要精确 packageManager 版本、pnpm v9 格式锁文件、单包目录、且所有包只来自 npm 官方 registry，可通过 npm exec 下载该固定 pnpm 版本并以 --frozen-lockfile 恢复；Yarn 项目需要精确 packageManager 版本与 Corepack SHA-224/SHA-512 完整性值、受支持格式的完整校验锁文件与单包目录，可通过固定版本 Corepack 以 immutable/frozen 模式恢复。三种安装都固定官方 registry、隔离缓存并跳过安装脚本；pnpm 固定命令会忽略父目录 workspace。不能更改固定参数或把令牌放进命令；锁文件含其他来源、项目含不支持配置或私有认证时不得启用网络恢复，继续尝试无网络的本地方案，并如实说明阻塞点。',
  'Go 模块依赖失败时，只对精确的 go test/build/run/vet/list 命令自动判断；go.mod 与 go.sum 必须通过校验、无 replace，Go workspace 关闭，模块只能经官方 proxy.golang.org 与 sum.golang.org 下载，模块缓存留在 SANMAO.AI 私有数据目录；Go 工具链缺失仍要先真实诊断，不得假装已安装。',
  'Rust crate 依赖失败时，只对 cargo test/run/build/check/clippy/doc/bench/metadata 自动判断；Cargo.lock 中所有 registry 包必须来自 crates.io 且带 SHA-256 校验和，Git/替代 registry 依赖及项目或父目录 Cargo source 配置都会关闭自动恢复。固定 cargo fetch --locked 写入项目专属 CARGO_HOME，随后原命令在离线沙箱中复测；fetch 不运行 build scripts。',
  '.NET 依赖失败时，只对 dotnet build/test/run/publish/pack 的 NETSDK1004、NU1101、NU1102 错误尝试恢复；必须是目录内唯一项目文件，packages.lock.json 每个 NuGet 包都包含有效 SHA-512 contentHash，且项目与父目录没有自定义 NuGet.Config。恢复命令使用 --locked-mode 与隔离的 nuget.org 配置，包缓存位于 SANMAO.AI 私有数据目录；其他 dotnet 命令和复测都保持断网。',
  '命令失败后仅依据结构化、脱敏诊断调整方案；只有明确非零退出码且处于完全访问时，才可自动尝试一次不同命令。超时、取消、沙箱不可用或未知状态不得重试；不得重放原命令。完成后核对生成物或状态再汇报。',
].join('\n');
