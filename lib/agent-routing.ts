import { agentInstructionText, classifyAgentDeliverable, inferAgentRequestMode, isAgentFeedback, isCreativeSimulation, isCapabilityQuestion, isExplicitMcpUse, isMcpUsageQuestion, isImageEditRequest, type AgentDeliverable, type AgentIntentContext, type AgentIntentDecision, type AgentIntentMessage } from '@/lib/agent-intent';
import { agentResearchBeforeDelivery, classifyBrowserAutomation, classifyDesktopAutomation, extractGithubMcpInstallRequest, likelyArtifactGenerationRequest, likelyFileGenerationRequest, likelyFilesystemRequest, likelyMcpManagementRequest, likelyVideoDownloadRequest, prohibitsFileDelivery, shouldUseAgentWebSearch, standaloneBrowserUrl, type BrowserAutomationIntent } from '@/lib/agent-web';
import { declinesExternalLookup, isLocalInformationRequest, isServiceRecordRequest, isDirectAnswerTask } from '@/packages/agent-core/web-intent';
import { classifyAgentInformationSource } from '@/packages/agent-core/information-routing';
import { hasAdditionalProjectWork, projectExecutionExcluded, scanProjectPathMentions, selectDirectLocalProjectCheck } from '@/packages/agent-core/local-project-check';
import { selectLocalDeviceRequest } from '@/packages/agent-core/local-device-request';
import type { AgentExternalRouteDecision, AgentContextNeed, AgentRequestDecision, AgentRequestRoutingOptions,
  AgentArtifactKind, AgentRequestRoute, AgentWebPolicy, AgentToolPlan, AgentToolTarget, AgentToolCapability, AgentRequestCandidate as AgentRouteCandidate } from '@/packages/contracts/planning';
import type { AgentDecisionOperation, AgentExecutionTarget } from '@/packages/contracts/agent-decision';
import type { SkillRouteDecision } from '@/packages/contracts/skill';
import { isAgentProjectCommandId, type AgentProjectCommandId } from '@/packages/contracts/project-command';
import { isValidAgentProjectTerminalCommand } from '@/packages/contracts/project-terminal';
import { isSoftwareProjectBuildRequest } from '@/packages/agent-core/software-project-request';
import { isAgentExplicitProjectCodeWorkRequest, isWorkModeProjectIncident } from '@/packages/agent-core/interaction-mode';

export type { AgentArtifactKind, AgentContextNeed, AgentWebPolicy, AgentRequestRoute, AgentToolPlan,
  AgentRequestCandidate as AgentRouteCandidate, AgentRequestDecision, AgentExternalRoute, AgentExternalRouteDecision } from '@/packages/contracts/planning';

/** Parse the bounded routing result returned by the configured decision model. */
export function parseAgentExternalRouteDecision(value: unknown): AgentExternalRouteDecision | null {
  const text = String(value || '').trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, '').trim();
  if (!text || text.length > 800) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const candidate = parsed as Record<string, unknown>;
  if (candidate.route !== 'none' && candidate.route !== 'web' && candidate.route !== 'mcp') return null;
  if (typeof candidate.reason !== 'string' || !candidate.reason.trim()) return null;
  return { route: candidate.route, reason: candidate.reason.trim().slice(0, 160) };
}

const creationVerbPattern = /(?:生成|制作|创建|导出|下载|保存|整理|整理成|输出|写|准备|打包|压缩|做成|做一份|做一个|来一份|来一个|给我一份|给我一个)/i;
const wordPattern = /(?:word|docx|文档|报告|方案|合同|简历|周报|日报|月报|纪要|会议记录|报价单|排期表|计划表|预算表|申请表|邀请函|感谢信|演讲稿|发言稿|致辞|问卷|汇报|论文|说明书|手册)/i;
const excelPattern = /(?:excel|xlsx|表格|报表|台账|清单|数据表|排期表|计划表|预算表)/i;
const pptPattern = /(?:ppt|pptx|幻灯片|演示文稿|演示|deck)/i;
const archivePattern = /(?:zip|压缩包|打包|压缩成|资料包)/i;
const filePattern = /(?:文件|附件|csv|tsv|json|markdown|\.md\b|\.txt\b|\.html\b|\.css\b|\.svg\b|\.xml\b|\.yaml\b|代码文件|脚本文件)/i;
const contextReferencePattern = /(?:刚才|上一条|上面|之前|此前|继续|再来|再写|再做|基于|按照|按刚才|这个|这张|这份|该|它|他|她|同上|沿用|保持|换成|改成|第[一二三四五六七八九十\d]+张)/i;
const selfContainedPattern = /(?:只根据这句话|只看本句|不要结合上下文|无需上下文|独立回答|不参考历史|不用参考之前)/i;
const externalServiceActionPattern = /(?:mcp|model context protocol|接入|连接|调用|同步|提交|发送|发到|创建|更新|删除|读取|查看|列出|搜索|查询).{0,24}(?:github|gitlab|notion|slack|飞书|钉钉|云盘|数据库|仓库|远程服务|外部服务|连接器|api)|(?:github|gitlab|notion|slack|飞书|钉钉|云盘|数据库|仓库|远程服务|外部服务|连接器).{0,24}(?:接入|连接|调用|同步|提交|发送|创建|更新|删除|读取|查看|列出|搜索|查询)/i;
const githubRepositoryEntityPattern = /(?:github(?:\.com)?|仓库|项目|repo|pull request|\bpr\b|issue|commit|提交|分支|branch|release)/i;
const githubRepositoryQueryActionPattern = /(?:我的|当前|这个|该|本|上述|上面|最近|最新|多少|几个|哪些|列表|列出|查看|看看|查询|搜索|状态|详情|有|谁|合并)/i;
const contextualBrowserActionPattern = /^(?:(?:please|then|now|next)\s+)?(?:click|tap|select|choose|scroll|type|fill|submit|like|comment|reply|play)\b/i;
const contextualBrowserActionZhPattern = /^(?:(?:请|麻烦|帮我|然后|接着|再)\s*)?(?:点击|点一下|点开|选择|选中|滚动|输入|填写|提交|点赞|收藏|评论|回复|播放)(?=\s|第|这|那|上|下|一|\d|[\u4e00-\u9fff])/i;
const failedBrowserResponsePattern = /(?:navigation|page|browser).{0,28}(?:failed|not opened|not loaded|could not|unable to)|(?:failed|not completed|not executed|could not|unable to).{0,28}(?:open|navigate|load|browser|page)|(?:打开|访问|导航|页面|浏览器).{0,12}(?:失败|未执行|未完成|没成功|没有成功|无法|未能)|(?:失败|未执行|未完成|无法|未能).{0,12}(?:打开|访问|导航|页面|浏览器)|(?:操作|请求|任务).{0,16}(?:尚未执行|未执行|失败|未完成|无法完成)|(?:模型没有成功调用|没有成功调用所需工具)|没有打开的页面/i;

const desktopApplicationFailurePattern = /(?:闪退|崩溃|崩了|启动失败|无法启动|打开后退出|启动后退出|crash(?:es|ed)?|fails? to (?:start|launch)|closes? immediately)/iu;
const desktopRepairFollowUpPattern = /^(?:(?:请|麻烦|那就|那|现在|直接|帮我|请帮我|给我|就|你)\s*){0,5}(?:修复|修好|修一下|修理|处理好|解决|fix(?:\s+it)?|repair(?:\s+it)?)(?:一下|它|这个|吧)?[。！!]?$/iu;
const localApplicationContextPattern = /(?:windows|\bwin(?:dows)?\b|电脑|桌面|本地|软件|应用程序|客户端|桌面端|程序|\bapp\b|\bapplication\b)/iu;
const namedApplicationLaunchFailurePattern = /(?:^|[\s，,：:「『“"(])(?:\p{Lu}[\p{L}\p{N}._-]*(?:\s+\p{Lu}[\p{L}\p{N}._-]*){0,3}|\p{L}[\p{L}\p{N}._-]{1,24}\s+20\d{2})\s*(?:一)?(?:启动|打开|运行)(?:后|就|时|立即|马上)?[^。！？?]{0,20}(?:闪退|崩溃|崩了|启动失败|无法启动|打开后退出|启动后退出|crash(?:es|ed)?|fails? to (?:start|launch)|closes? immediately)/u;

function isDesktopApplicationFailureReport(input: string) {
  const text = String(input || '').replace(/\s+/g, ' ').trim();
  if (!text || !desktopApplicationFailurePattern.test(text)
    || /(?:https?:\/\/|www\.|项目|源代码|代码|脚本|编译|构建|服务器|容器)/iu.test(text)) return false;
  return localApplicationContextPattern.test(text) || namedApplicationLaunchFailurePattern.test(text);
}

function recentDesktopRepairContinuation(input: string, messages: AgentIntentMessage[]) {
  const text = String(input || '').replace(/\s+/g, ' ').trim();
  if (!desktopRepairFollowUpPattern.test(text)) return false;
  const history = Array.isArray(messages) ? messages : [];
  let previousUserIndex = -1;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (history[index]?.role === 'user') {
      previousUserIndex = index;
      break;
    }
  }
  if (previousUserIndex < 0 || !isDesktopApplicationFailureReport(String(history[previousUserIndex]?.content || ''))) return false;
  const assistantText = history.slice(previousUserIndex + 1).reverse().find((message) => message?.role === 'assistant')?.content || '';
  return Boolean(String(assistantText).trim());
}

function recentBrowserContinuation(input: string, messages: AgentIntentMessage[]) {
  const text = String(input || '').replace(/\s+/g, ' ').trim();
  if (!text || /[?？]\s*$/.test(text) || !(contextualBrowserActionPattern.test(text) || contextualBrowserActionZhPattern.test(text))) return null;

  let previousUserIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'user') {
      previousUserIndex = index;
      break;
    }
  }
  if (previousUserIndex < 0) return null;

  const previousInstruction = String(messages[previousUserIndex]?.content || '').trim();
  if (!['execute', 'follow_up'].includes(inferAgentRequestMode(previousInstruction))) return null;
  const previousBrowserIntent = classifyBrowserAutomation(previousInstruction);
  if (!previousBrowserIntent.shouldAutomate) return null;
  if (!previousBrowserIntent.destination && !['explicit-page-context', 'explicit-browser-navigation'].includes(previousBrowserIntent.reason)) return null;

  const assistantResponse = messages.slice(previousUserIndex + 1).reverse().find((message) => message?.role === 'assistant');
  const assistantText = String(assistantResponse?.content || '').trim();
  if (!assistantText || failedBrowserResponsePattern.test(assistantText)) return null;

  return previousBrowserIntent;
}

function isGithubRepositoryQuery(text: string, messages: AgentIntentMessage[]) {
  if (!githubRepositoryEntityPattern.test(text) || !githubRepositoryQueryActionPattern.test(text)) return false;
  const hasRepositoryEntity = /(?:仓库|项目|repo|pull request|\bpr\b|issue|commit|提交|分支|branch|release)/i.test(text);
  if (/github(?:\.com)?/i.test(text)) return hasRepositoryEntity;
  // “这个仓库最近的 PR/Issue”常见于用户先给出 GitHub 地址、下一轮再追问。
  // 只有明确的远端 PR/Issue 等实体才在没有当前轮 GitHub 字样时沿用该上下文，
  // 避免把普通本地项目问题误发给 GitHub MCP。
  if (/(?:pull request|\bpr\b|issue|commit|提交|分支|branch|release)/i.test(text)) return true;
  const prior = messages.findLast(message => message.role === 'user');
  return /(?:这个|那个|该|上述|上面(?:的)?)(?:仓库|repo)/iu.test(text)
    && /github(?:\.com)?/iu.test(prior?.content || '');
}
function artifactKindFor(text: string, fileDeliveryRequested: boolean) {
  // A local file edit can mention both an extension and "write" in a
  // prohibition (for example, "do not write before I confirm"). Treat that
  // as a filesystem operation unless the user explicitly requests a
  // downloadable deliverable.
  if (prohibitsFileDelivery(text) && !/(?:word|docx|excel|xlsx|pptx?|zip|压缩包|报告|方案|合同|简历|周报|日报|月报|纪要|会议记录|汇报|论文|说明书|手册|表格|报表|台账|清单|数据表|幻灯片|演示文稿)/i.test(text)) return 'none' as const;
  if (!fileDeliveryRequested && likelyFilesystemRequest(text)) return 'none' as const;
  if (!creationVerbPattern.test(text) && !fileDeliveryRequested) return 'none' as const;
  if (archivePattern.test(text)) return 'archive' as const;
  if (pptPattern.test(text)) return 'ppt' as const;
  if (excelPattern.test(text) && !/(?:封面图|图片|配图)/i.test(text)) return 'excel' as const;
  if (wordPattern.test(text) && !/(?:封面图|图片|配图)/i.test(text)) return 'word' as const;
  if (fileDeliveryRequested || filePattern.test(text)) return 'file' as const;
  return 'none' as const;
}

function contextDecision(text: string, messages: AgentIntentMessage[]) {
  if (selfContainedPattern.test(text) || !messages.length) return { need: 'none' as const, reason: '本轮没有必要读取旧对话。' };
  if (contextReferencePattern.test(text) || text.length <= 12) return { need: 'required' as const, reason: '检测到省略、指代或短确认，需要最近对话才能执行。' };
  return { need: 'recent' as const, reason: '保留少量近期消息，避免把完整历史重复发送给模型。' };
}

function candidate(route: AgentRequestRoute, score: number, ...signals: string[]): AgentRouteCandidate {
  return { route, score, signals: signals.filter(Boolean) };
}

type ToolPlanInput = {
  base: AgentToolPlan;
  text: string;
  intent: AgentIntentDecision;
  route: AgentRequestRoute;
  artifactKind: AgentArtifactKind;
  contextNeed: AgentContextNeed;
  hasReferences: boolean;
  filesystem: boolean;
  browserAutomation: boolean;
  desktopAutomation: boolean;
  localDevice: boolean;
  connectorAction: boolean;
  skillActivation: boolean;
  skillInstallation: boolean;
  useNativeWeb: boolean;
  useNativeArtifact: boolean;
};

function buildToolPlan(input: ToolPlanInput): AgentToolPlan {
  const { base, text, intent, route, artifactKind, contextNeed, hasReferences, filesystem, browserAutomation, desktopAutomation, localDevice, connectorAction, skillActivation, skillInstallation, useNativeWeb, useNativeArtifact } = input;
  const orderedTools: AgentToolTarget[] = [];
  const requiredCapabilities: AgentToolCapability[] = [];
  const add = (tool: AgentToolTarget, capability?: AgentToolCapability) => {
    if (!orderedTools.includes(tool)) orderedTools.push(tool);
    if (capability && !requiredCapabilities.includes(capability)) requiredCapabilities.push(capability);
  };

  let operation: AgentDecisionOperation = 'answer';
  let executionTarget: AgentExecutionTarget = 'conversation';
  if (localDevice) {
    operation = 'execute';
    executionTarget = 'local-workspace';
    add('local-device', 'local-device');
  }
  if (useNativeWeb) {
    operation = 'search';
    executionTarget = 'external-service';
    add('native-web', 'web-search');
  }
  if (browserAutomation) {
    operation = 'execute';
    executionTarget = 'external-service';
    add('browser', 'browser');
  }
  if (filesystem) {
    operation = /(?:修改|编辑|修复|删除|写入|写|创建|重命名|移动|运行|执行|构建|测试|安装|启动|部署|打包)/i.test(text) ? 'execute' : 'inspect';
    executionTarget = 'local-workspace';
    add('filesystem', 'filesystem-read');
    if (operation === 'execute' && /(?:修改|编辑|修复|删除|写入|写|创建|重命名|移动|安装|启动|部署|打包)/i.test(text)) add('filesystem', 'filesystem-write');
    if (selectLocalProjectCommand(text) || /(?:运行|执行|测试|构建|编译|typecheck|lint|npm\s+(?:run\s+)?(?:test|build|check))/i.test(text)) add('project-command', 'project-command');
  }
  if (connectorAction || base.useMcp) {
    if (!browserAutomation && !filesystem) operation = /(?:创建|更新|删除|写入|提交|发送|同步|安装|接入|连接|配置)/i.test(text) ? 'execute' : 'inspect';
    if (!filesystem && !browserAutomation && !desktopAutomation) executionTarget = 'external-service';
    add('mcp', 'mcp');
  }
  if (skillActivation || skillInstallation) {
    operation = 'execute';
    add('skill', 'skill');
  }
  if (useNativeArtifact || artifactKind !== 'none') {
    operation = 'export';
    add('artifact-generation', 'artifact-generation');
  }
  if (intent.deliverable === 'IMAGE' || intent.deliverable === 'BOTH') {
    const imageEdit = hasReferences && isImageEditRequest(text);
    operation = imageEdit ? 'edit' : 'generate';
    executionTarget = 'creative-project';
    add(imageEdit ? 'image-edit' : 'image-generation', imageEdit ? 'image-edit' : 'image-generation');
    if (intent.deliverable === 'BOTH') add('chat');
  } else if (intent.deliverable === 'CLARIFY') {
    operation = 'clarify';
  } else if (!orderedTools.length && (intent.mode === 'execute' || intent.mode === 'follow_up')) {
    operation = intent.deliverable === 'OTHER' ? 'execute' : 'answer';
  }

  if (!orderedTools.length) add('chat');
  if (orderedTools.includes('project-command')) {
    orderedTools.splice(orderedTools.indexOf('project-command'), 1);
    orderedTools.unshift('project-command');
  }
  const sideEffect = ['generate', 'edit', 'execute', 'export'].includes(operation)
    && (orderedTools.some(tool => tool !== 'native-web' && tool !== 'filesystem') || operation === 'export');
  return {
    ...base,
    operation,
    primaryTool: orderedTools[0],
    orderedTools,
    requiredCapabilities,
    executionTarget,
    requiresContext: contextNeed !== 'none',
    sideEffect,
  };
}

/** Detect an explicit command execution request, not discussion of a command. */
export function isExplicitCommandExecutionRequest(input: string) {
  const { commandText: text } = scanProjectPathMentions(String(input || '').replace(/\s+/g, ' ').trim());
  return hasExplicitCommandExecutionRequest(text);
}

function hasExplicitCommandExecutionRequest(text: string) {
  if (projectExecutionExcluded(text)) return false;
  const command = /(?:`[^`]*(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|lint|build|check|typecheck)\b[^`]*`|\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|lint|build|check|typecheck)\b|\b(?:typecheck|type-check|lint|build|test|check)\b)/i.exec(text);
  if (!command) return false;

  const match = command;
  const beforeMatch = text.slice(0, match.index);
  const action = [...beforeMatch.matchAll(/(?:运行|执行|跑|\b(?:run|execute)\b)(?:一次|一遍|一下)?(?:真实|实际)?/gi)].at(-1);
  if (!action || beforeMatch.slice(action.index + action[0].length).trim().length > 32) return false;

  const beforeAction = beforeMatch.slice(0, action.index);
  return !/(?:不要|别|禁止|不必|无需|don't|do not|never)\s*$/i.test(beforeAction)
    && !/(?:怎么|如何|怎样|为什么|解释|介绍|说明|教我|告诉我)\s*$/i.test(beforeAction);
}

/** A request for the app's fixed command is enough to build its approval, without a chat model. */
export function selectLocalProjectCommand(input: string): AgentProjectCommandId | 'typecheck' | null {
  if (/[\r\n]/u.test(input.trim())) return null;
  const direct = selectDirectLocalProjectCheck(input);
  if (direct) return direct;
  const text = String(input || '').replace(/\s+/g, ' ').trim();
  const literal = /^(?:npm|pnpm|yarn|bun)\s+run\s+(test|lint|build|check|typecheck)$/i.exec(text)?.[1].toLowerCase();
  if (/^(?:npm|pnpm|yarn|bun)\s+test$/i.test(text)) return 'test';
  if (literal === 'typecheck' || isAgentProjectCommandId(literal)) return literal;
  const { commandText } = scanProjectPathMentions(text);
  if (!hasExplicitCommandExecutionRequest(commandText) || /^(?:请问|怎么|如何|怎样|为什么|假设|例如|示例|举例|给我.{0,10}(?:命令|示例))|[?？]$|(?:确认|批准|同意)(?:后|之后)再/u.test(text)) return null;
  const commands = [...commandText.matchAll(/\b(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?)?(test|lint|build|check|type[ -]?check)\b/gi)];
  if (commands.length !== 1) return null;
  const [command, name] = commands[0];
  const index = commands[0].index;
  const before = commandText.slice(0, index);
  // A named script or another runner must go to the project loop intact.
  // Reducing e.g. test:e2e or node --test to the fixed test script changes the task.
  if (/^(?:[:.][\w-]|-)/u.test(commandText.slice(index + command.length))
    || /(?:[-./\\:]|\b(?:node|go|cargo|dotnet|vite|next|exec|npx)\s+)$/iu.test(before)) return null;
  const after = text.slice(index + command.length).replace(/^[`”」"']/u, '').trim();
  if (hasAdditionalProjectWork(before, after)) return null;
  // Extra command arguments, chaining and requests for a subsequent edit do not use a single-script approval.
  if (/[;&|<>$\x60]/u.test(command) || /^(?:--?|[;&|<>$\x60]|[a-z0-9_./])/iu.test(after)
    || /(?:并|然后|同时|之后|接着)\s*(?:修复|修改|改正|格式化|执行|运行)|\b(?:and|then)\s+(?:fix|edit|run|execute)\b/iu.test(after)
    || /(?:--\S*|[;&|<>$])\s*[`“「"']?$/u.test(before)) return null;
  const id = name.toLowerCase().replace(/[ -]/g, '');
  return id === 'typecheck' || isAgentProjectCommandId(id) ? id : null;
}

export function isSupportedProjectCommandExecutionRequest(input: string) {
  return isAgentProjectCommandId(selectLocalProjectCommand(input));
}

/** Identify explicit attempts to use a command runner, including recipes outside the fixed commands. */
export function isExplicitControlledCommandExecutionRequest(input: string) {
  const text = String(input || '').replace(/\s+/g, ' ').trim();
  if (!text || /^(?:请问|怎么|如何|为什么|为何|解释|说明|介绍|教我|示例|例如|原文|假设|what\b|how\b|why\b|explain\b|example\b|for example\b)/iu.test(text)
    || /(?:不要|别|禁止|不必|无需|不用)\s*(?:(?:实际|真的|直接|自动|再)\s*)?(?:(?:通过|使用|用)\s*)?(?:受控\s*)?(?:shell|命令(?:行)?|终端|命令执行器)\s*(?:运行|执行(?!器)|启动|跑|调用)|(?:不要|别|禁止|不必|无需|不用)\s*(?:实际|真的|直接|自动|再)?\s*(?:运行|执行(?!器)|启动|跑|调用)|\b(?:do not|don't|never)\s+(?:actually\s+|really\s+)?(?:run|execute|launch|call)\b/iu.test(text)) return false;
  const mentionsRunner = /(?:受控\s*(?:shell|命令(?:行)?|终端|执行器)|命令执行(?:能力|器|测试)|command\s+(?:executor|runner)|命令行|\bshell\b|\bterminal\b)/iu.test(text);
  const requestsExecution = /(?:运行|执行(?!器|能力|测试)|启动|调用|\b(?:run|execute|launch)\b)/iu.test(text);
  return mentionsRunner && requestsExecution;
}

function extractUnquotedControlledProjectCommand(text: string): string | null {
  const prefixes = [
    /(?:(?:通过|使用|用)\s*)?(?:受控\s*)?(?:shell|命令(?:行)?|终端|命令执行器)(?:中|里)?\s*(?:运行|执行(?!器)|启动|跑|调用)\s*(?:命令\s*)?(?:[:：]\s*)?/giu,
    /(?:use|using|via|in)\s+(?:the\s+)?(?:controlled\s+)?(?:shell|terminal)\s+to\s+(?:run|execute|launch)\s*/giu,
  ];
  const matches = prefixes.flatMap((pattern) => [...text.matchAll(pattern)]);
  if (matches.length !== 1) return null;

  const prefix = matches[0];
  let command = text.slice(prefix.index + prefix[0].length).trim();
  let after = '';
  const reportSuffixes = [
    /(?:\s*(?:[,，]\s*)?(?:并\s*)?(?:请\s*)?(?:告诉我|报告|提供|返回|贴出|显示|给出|汇报)(?:真实|实际)?(?:的)?(?:终端)?(?:输出|结果|退出码|状态)(?:给我)?[。！？.!?]*)$/u,
    /(?:\s*,?\s*(?:and\s+)?(?:tell|show|report|provide|return)\s+me\s+(?:the\s+)?(?:actual\s+|real\s+)?(?:output|result|exit code|status)[.!?]*)$/iu,
  ];
  const report = reportSuffixes.map((pattern) => pattern.exec(command)).find(Boolean);
  if (report?.index !== undefined) {
    after = report[0];
    command = command.slice(0, report.index).trim();
  }
  command = command.replace(/[。！？.!?]+$/u, '').trim();
  if (!command || !/^[\x20-\x7e]+$/u.test(command)
    || /[;&|<>]/u.test(command) || /\b(?:and|then)\b/iu.test(command)) return null;

  const before = text.slice(0, prefix.index);
  return !hasAdditionalProjectWork(before, after) && isValidAgentProjectTerminalCommand(command) ? command : null;
}

/** Return one exact, single-line command only when the user explicitly asks to execute it. */
export function extractExplicitControlledProjectCommand(input: string): string | null {
  const text = String(input || '');
  if (!isExplicitControlledCommandExecutionRequest(text)) return null;

  const fenced = [...text.matchAll(/\x60{3}(?:bash|sh|zsh|powershell|pwsh|cmd|bat|shell)?[ \t]*\r?\n([\s\S]*?)\x60{3}/giu)];
  const inline = [...text.matchAll(/(?<!\x60)\x60([^\x60\r\n]+)\x60(?!\x60)/gu)];
  if (fenced.length === 1 && inline.length === 0) {
    const command = fenced[0][1].trim();
    const before = text.slice(0, fenced[0].index);
    const after = text.slice(fenced[0].index + fenced[0][0].length);
    return !hasAdditionalProjectWork(before, after) && !/[\r\n]/u.test(command) && isValidAgentProjectTerminalCommand(command)
      ? command : null;
  }
  if (fenced.length === 0 && inline.length === 0) return extractUnquotedControlledProjectCommand(text);
  if (fenced.length !== 0 || inline.length !== 1) return null;

  const command = inline[0][1].trim();
  const before = text.slice(0, inline[0].index);
  const after = text.slice(inline[0].index + inline[0][0].length);
  if (hasAdditionalProjectWork(before, after)) return null;
  return isValidAgentProjectTerminalCommand(command) ? command : null;
}

export function isExplicitProjectTypecheckRequest(input: string) {
  return selectLocalProjectCommand(input) === 'typecheck';
}

/** Match an explicitly named command runner in this turn's offered tools. */
export function isCommandExecutionToolName(value: unknown) {
  const name = String(value || '').trim().toLowerCase();
  const leaf = name.split('__').at(-1) || name;
  return /^(?:project_terminal_(?:jobs|job_cancel)|project_worktree|(?:(?:run|execute|exec)_)?(?:project_)?(?:command|(?:shell|terminal|bash|powershell|cmd)(?:_command)?)(?:_(?:run|execute|exec))?)$/.test(leaf);
}

/**
 * Shared local first-pass router. It borrows Fast Browser Use's useful idea:
 * constrain the model to a small, inspectable candidate set before execution.
 * It does not require a local model; ambiguous requests can still use the
 * already configured cloud model as a semantic tie-breaker.
 */
function isFilesystemLocationContinuation(input: string, messages: AgentIntentMessage[]) {
  const text = String(input || '').replace(/\s+/g, ' ').trim();
  if (!text || /[?？]\s*$/.test(text)) return false;
  const history = Array.isArray(messages) ? messages : [];
  const last = history.at(-1);
  if (last?.role !== 'assistant') return false;
  const assistantText = String(last.content || '');
  const askedForLocation = /(?:请|麻烦|需要|请你|能否)?[^。！？?!]{0,24}(?:提供|告诉|发(?:给)?我|给(?:我)?|选择|指定|补充)[^。！？?!]{0,24}(?:本地)?(?:项目)?(?:文件夹|目录|路径|工作区|位置)|(?:文件夹|目录|路径|工作区).{0,20}(?:在哪|是什么|请提供|请告诉|发给我)/i.test(assistantText);
  if (!askedForLocation) return false;
  const priorUser = [...history].reverse().find((message) => message.role === 'user');
  if (!priorUser || !likelyFilesystemRequest(String(priorUser.content || ''), assistantText)) return false;
  return /(?:[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+|(?:^|\s)(?:\.{1,2}[\\/]|~[\\/])|(?:目录|文件夹|路径|工作区|草稿|项目根|桌面|下载|documents|workspace))/i.test(text);
}
export function classifyAgentRequest(input: string, context: AgentIntentContext = {}, options: AgentRequestRoutingOptions = {}): AgentRequestDecision {
  const text = options.intent ? String(input || '').replace(/\s+/g, ' ').trim() : agentInstructionText(undefined, input);
  const interactionMode = options.interactionMode ?? context.interactionMode;
  const conversationMode = interactionMode === 'conversation';
  const planMode = interactionMode === 'plan';
  const messages = Array.isArray(context.messages) ? context.messages : [];
  // The API route already classifies the latest user instruction before it
  // builds this bounded route plan. Reuse that result to avoid running the
  // same regex classifier twice on every request.
  const intentContext: AgentIntentContext = {
    ...context,
    interactionMode: options.interactionMode ?? context.interactionMode,
    projectWritable: options.projectWritable ?? context.projectWritable,
  };
  const intent = options.intent || classifyAgentDeliverable(input, intentContext);
  const skillRoute = options.skillRoute || { enabled: false, matched: false, explicit: false, confidence: 'none', skillId: '', skillName: '', reason: '未执行技能路由。' } satisfies SkillRouteDecision;
  const standaloneUrl = options.allowImplicitBrowser !== false && !context.hasReferences && !context.hasFiles && !skillRoute.explicit
    ? standaloneBrowserUrl(input) : '';
  if (!conversationMode && standaloneUrl && !extractGithubMcpInstallRequest(standaloneUrl, options.previousAssistant)
    && !likelyVideoDownloadRequest(standaloneUrl, messages)) {
    const enabled = options.webMode !== 'off';
    const reason = enabled ? '仅收到一个链接，本轮只打开该页面并核对是否到达。' : '联网已关闭，本轮不打开链接。';
    const route = enabled ? 'browser' : 'chat';
    return {
      policy: { lane: enabled ? 'action' : 'answer', web: 'forbid', discoverMcp: false, allowMcp: enabled },
      intent: { ...intent, deliverable: 'TEXT', mode: enabled ? 'execute' : 'ask', confidence: 'high', label: '查看链接', summary: reason, reason, signals: ['独立网页链接'] },
      route, artifactKind: 'none', contextNeed: 'none', contextReason: '独立链接不继承旧对话的操作。',
      desktopAutomation: false, browserAutomation: enabled,
      browserIntent: { shouldAutomate: enabled, destination: standaloneUrl, steps: enabled ? ['navigate'] : [], confidence: 'high', reason: 'standalone-url' },
      filesystem: false, web: { shouldSearch: false, reason: enabled ? 'ordinary-chat' : 'off', query: '' },
      information: { source: 'browser', needsExternalWeb: false, reason }, needsTools: enabled,
      tools: buildToolPlan({
        base: { useMcp: enabled, useBrowserMcp: enabled, useFilesystemMcp: false, useSkills: false, useNativeWeb: false, useNativeArtifact: false, reason },
        text, intent: { ...intent, deliverable: 'TEXT', mode: enabled ? 'execute' : 'ask' }, route, artifactKind: 'none', contextNeed: 'none',
        hasReferences: false, filesystem: false, browserAutomation: enabled, desktopAutomation: false, localDevice: false,
        connectorAction: enabled, skillActivation: false, skillInstallation: false, useNativeWeb: false, useNativeArtifact: false,
      }),
      skillRoute, candidates: [candidate(route, 120, '独立网页链接')],
    };
  }
  const requestMode = intent.mode || inferAgentRequestMode(text);
  const capabilityQuestion = isCapabilityQuestion(text);
  const discussion = isAgentFeedback(text) || isCreativeSimulation(text) || capabilityQuestion || isMcpUsageQuestion(text);
  const mayRequestExternalData = !discussion && !isDirectAnswerTask(text) && !declinesExternalLookup(text);
  const currentBrowserIntent: BrowserAutomationIntent = mayRequestExternalData && !conversationMode ? classifyBrowserAutomation(text)
    : { shouldAutomate: false, destination: '', steps: [], confidence: 'high', reason: 'declined-navigation' };
  const browserContinuation = conversationMode || currentBrowserIntent.reason === 'declined-navigation' ? null : recentBrowserContinuation(text, messages);
  const filesystemContinuation = !conversationMode && isFilesystemLocationContinuation(text, messages);
  const desktopRepairContinuation = !conversationMode && !planMode && requestMode !== 'discuss'
    && recentDesktopRepairContinuation(text, messages);
  const executable = requestMode === 'execute' || requestMode === 'follow_up' || Boolean(browserContinuation)
    || filesystemContinuation || desktopRepairContinuation;
  const softwareBuildRequest = isSoftwareProjectBuildRequest(text);
  const fileDeliveryRequested = likelyFileGenerationRequest(text)
    || (softwareBuildRequest && options.projectWritable !== true
      && !(options.interactionMode === 'work' && isWorkModeProjectIncident(text)));
  // “文档” may describe a converter's input format. For software requests,
  // select project execution when writable access exists and a runnable file
  // otherwise; never turn that feature noun into a Word deliverable.
  const artifactKindCandidate = softwareBuildRequest
    ? fileDeliveryRequested ? 'file' as const : 'none' as const
    : artifactKindFor(text, fileDeliveryRequested);
  const desktopIntent = conversationMode ? { shouldAutomate: false, reason: 'conversation-mode' } : classifyDesktopAutomation(text);
  const browserIntent: BrowserAutomationIntent = browserContinuation && !currentBrowserIntent.shouldAutomate
    ? {
      ...currentBrowserIntent,
      shouldAutomate: true,
      destination: browserContinuation.destination,
      confidence: 'high',
      reason: 'browser-context-follow-up',
    }
    : currentBrowserIntent;
  const skillInstallation = !conversationMode && executable && !/[?？]\s*$/.test(text) && /(?:skill|技能)/i.test(text)
    && /(?:安装|导入|创建|制作|做成|打包成|生成|沉淀|install|import|create|build)/i.test(text);
  const artifactKind = skillInstallation ? 'none' as const : artifactKindCandidate;
  const desktopAutomation = !conversationMode && executable && !skillInstallation
    && (desktopIntent.shouldAutomate || desktopRepairContinuation);
  const browserAutomation = !conversationMode && executable && !skillInstallation && !desktopAutomation && browserIntent.shouldAutomate;
  const filesystem = !conversationMode && executable && !skillInstallation && (filesystemContinuation || likelyFilesystemRequest(text, options.previousAssistant || '')
    || (softwareBuildRequest && options.projectWritable === true)
    || (options.interactionMode !== 'conversation' && options.interactionMode !== 'plan'
      && options.projectWritable === true && (isWorkModeProjectIncident(text)
        || isAgentExplicitProjectCodeWorkRequest(text, true))));
  const contextInfo = desktopRepairContinuation
    ? { need: 'required' as const, reason: '本轮明确承接最近一项本机软件故障并要求修复，需保留故障目标与排查上下文。' }
    : browserContinuation
    ? { need: 'required' as const, reason: '本轮是最近已成功浏览器任务的明确页面操作，需承接站点和页面上下文。' }
    : filesystemContinuation
      ? { need: 'required' as const, reason: '本轮是上一项本地文件任务的目录补充，需承接原任务并重新应用文件授权策略。' }
      : contextDecision(text, messages);
  // `context.messages` is the prior conversation for callers from the Agent
  // route, so do not drop its newest item a second time. That item is often
  // exactly the topic needed to resolve a short web follow-up.
  const webContext = contextInfo.need === 'none' ? [] : messages.slice(-8).map((message) => ({
    role: (message.role === 'assistant' || message.role === 'user' ? message.role : undefined) as 'assistant' | 'user' | undefined,
    content: message.content,
  }));
  // Web search is a read-only route. It must be evaluated before the
  // execute/ask distinction so questions such as "今天有什么新闻？" can
  // search without becoming an MCP operation.
  const skillActivation = !conversationMode && skillRoute.enabled && (skillRoute.matched || skillRoute.explicit);
  const localDevice = !conversationMode && Boolean(selectLocalDeviceRequest(text));
  const localDeviceInformation = isLocalInformationRequest(text);
  const serviceReadLead = /^(?:请|帮我|请帮我)?(?:查一下|查询|列出|读取|检查|看看|显示|搜索|search|list|read|show|get|find)/iu.test(text);
  const serviceQuery = mayRequestExternalData && isServiceRecordRequest(text)
    && (conversationMode ? serviceReadLead : executable || serviceReadLead);
  const githubRepositoryQuery = mayRequestExternalData && isGithubRepositoryQuery(text, messages);
  const readOnlyMcpQuery = conversationMode && !/^(?:请|帮我|请帮我)?[^。！？?!]{0,40}(?:创建|更新|删除|写入|提交|发送|修改|安装|create|update|delete|write|submit|send|install)/iu.test(text)
    && (serviceQuery || githubRepositoryQuery);
  const research = !context.hasFiles && !context.hasReferences ? agentResearchBeforeDelivery(text) : '';
  const nonSearchDelivery = (artifactKind !== 'none' && !research) || ['IMAGE', 'BOTH'].includes(intent.deliverable);
  const suggestedWeb = !text || skillActivation || skillInstallation || context.hasFiles || context.hasReferences || nonSearchDelivery
    ? { shouldSearch: false, reason: 'ordinary-chat' as const, query: '' }
    : shouldUseAgentWebSearch(options.webMode || 'auto', text, webContext);
  const explicitExternalAction = !conversationMode && mayRequestExternalData && executable && (
    isExplicitMcpUse(text)
    || (externalServiceActionPattern.test(text) && /(?:mcp|连接|接入|调用|同步|提交|发送|创建|更新|删除)/i.test(text))
  );
  // GitHub repository/PR/Issue queries are read-only actions even when written
  // as a question. They need MCP discovery and tool execution, but do not
  // grant any write permission.
  const connectorAction = !skillInstallation && (readOnlyMcpQuery || (!conversationMode && (githubRepositoryQuery || serviceQuery
    || (executable && (browserAutomation || filesystem || desktopAutomation || (mayRequestExternalData && likelyMcpManagementRequest(text)) || explicitExternalAction)))));
  const information = classifyAgentInformationSource(text, {
    capabilityQuestion,
    browserAutomation,
    filesystem,
    externalAction: connectorAction,
    localDevice: localDeviceInformation,
    webShouldSearch: suggestedWeb.shouldSearch && !connectorAction,
  });
  const web = information.needsExternalWeb ? suggestedWeb
    : { shouldSearch: false, reason: options.webMode === 'off' ? 'off' as const : 'ordinary-chat' as const, query: '' };
  if (web.shouldSearch && !connectorAction && artifactKind === 'none' && !['IMAGE', 'BOTH'].includes(intent.deliverable)) {
    const webTools = buildToolPlan({
      base: { useMcp: false, useBrowserMcp: false, useFilesystemMcp: false, useSkills: false, useNativeWeb: true, useNativeArtifact: false, reason: 'Read-only external information request.' },
      text, intent, route: 'web', artifactKind: 'none', contextNeed: contextInfo.need,
      hasReferences: Boolean(context.hasReferences), filesystem: false, browserAutomation: false, desktopAutomation: false,
      localDevice, connectorAction: false, skillActivation: false, skillInstallation: false, useNativeWeb: true, useNativeArtifact: false,
    });
    return {
      ...(web.reason !== 'always' && web.reason !== 'explicit-search' ? { review: 'web' as const } : {}),
      policy: { lane: 'search', web: 'require', discoverMcp: false, allowMcp: false },
      intent, route: 'web', artifactKind: 'none',
      contextNeed: contextInfo.need, contextReason: contextInfo.reason,
      desktopAutomation: false, browserAutomation: false, browserIntent, filesystem: false, readOnlyMcpQuery, web, information, needsTools: true,
      tools: webTools,
      skillRoute,
      candidates: [candidate('web', 120, web.reason)],
    };
  }
  // Non-execution modes never enter an executable candidate route. This is a
  // shared side-effect gate for capability questions, discussions and unclear
  // turns; feature words alone cannot activate image/file/web/MCP/Skill work.
  if (!executable && !web.shouldSearch && !skillActivation && !connectorAction) {
    const chatTools = buildToolPlan({
      base: { useMcp: false, useBrowserMcp: false, useFilesystemMcp: false, useSkills: false, useNativeWeb: false, useNativeArtifact: false, reason: '当前是询问、讨论或未确认的请求模式，先正常回复。' },
      text, intent, route: 'chat', artifactKind: 'none', contextNeed: contextInfo.need,
      hasReferences: Boolean(context.hasReferences), filesystem: false, browserAutomation: false, desktopAutomation: false,
      localDevice, connectorAction: false, skillActivation: false, skillInstallation: false, useNativeWeb: false, useNativeArtifact: false,
    });
    return {
      policy: { lane: 'answer', web: 'forbid', discoverMcp: false, allowMcp: false },
      intent,
      route: 'chat',
      artifactKind: 'none',
      contextNeed: contextInfo.need,
      contextReason: contextInfo.reason,
      desktopAutomation: false,
      browserAutomation: false,
      browserIntent,
      filesystem: false,
      readOnlyMcpQuery: false,
      web,
      information,
      needsTools: false,
      tools: chatTools,
      skillRoute,
      candidates: [candidate('chat', 60, '询问、讨论或待确认请求')],
    };
  }
  const candidates: AgentRouteCandidate[] = [];
  if (browserAutomation) candidates.push(candidate('browser', 112, '页面操作动作'));
  if (filesystem) candidates.push(candidate('filesystem', 110, '本地文件或项目操作'));
  if (artifactKind !== 'none') candidates.push(candidate(artifactKind, 108, '明确文件格式和交付动词'));
  if (intent.deliverable === 'IMAGE') candidates.push(candidate('image', intent.confidence === 'high' ? 106 : 76, ...intent.signals));
  if (intent.deliverable === 'BOTH') candidates.push(candidate('both', intent.confidence === 'high' ? 106 : 76, ...intent.signals));
  if (intent.deliverable === 'TEXT') candidates.push(candidate('text', intent.confidence === 'high' ? 104 : 72, ...intent.signals));
  if (web.shouldSearch && !browserAutomation && !filesystem) candidates.push(candidate('web', 102, web.reason));
  if (githubRepositoryQuery && !browserAutomation && !desktopAutomation) candidates.push(candidate('chat', 116, 'GitHub 仓库数据查询'));
  if (intent.deliverable === 'CLARIFY') candidates.push(candidate('clarify', 80, '交付形式不明确'));
  if (!candidates.length) candidates.push(candidate('chat', 60, '普通对话或问答'));
  candidates.sort((a, b) => b.score - a.score);
  const route = candidates[0].route;
  // A site name alone is not enough to load a connector: "搜索 GitHub 最新
  // 资料" belongs to the normal web path. MCP is reserved for explicit
  // connector/service actions or local/browser execution.
  const useMcp = connectorAction;
  const needsTools = useMcp || skillActivation || skillInstallation || ['image', 'both', 'word', 'excel', 'ppt', 'archive', 'file', 'browser', 'filesystem'].includes(route);
  const useBrowserMcp = browserAutomation;
  const useFilesystemMcp = filesystem;
  const useSkills = !browserAutomation && !filesystem && !intent.deliverable.toString().match(/^(IMAGE|BOTH)$/) && (skillActivation || skillInstallation);
  const useNativeArtifact = !skillInstallation && (artifactRouteIsGenerated(route) || artifactKind !== 'none' || fileDeliveryRequested || (!filesystem && likelyArtifactGenerationRequest(text)));
  const useNativeWeb = web.shouldSearch && !connectorAction && (route === 'web' || Boolean(research && useNativeArtifact));
  if (useNativeWeb && research && useNativeArtifact) web.query = research;
  const reason = useMcp ? '检测到外部服务或本地执行动作，优先使用受控 MCP。'
    : useSkills ? '检测到流程/模板/规范需求，先按需检索技能。'
      : useNativeWeb ? '检测到需要外部事实，先联网再回答。'
        : useNativeArtifact ? '检测到明确文件交付，调用对应内置工具。' : '普通回答不加载额外工具。';
  // Capability discovery is an execution resource. Do not probe every enabled
  // connector for an otherwise ordinary or ambiguous conversation turn.
  const discoverMcp = useMcp;
  const reviewMcp = !conversationMode && !needsTools && !useNativeArtifact && mayRequestExternalData && !localDevice && route === 'chat'
    && intent.mode === 'execute' && needsMcpCapabilityDiscovery(intent.mode, text, Boolean(context.hasFiles || context.hasReferences));
  const webPolicy: AgentWebPolicy = useNativeWeb ? 'require' : 'forbid';
  const toolPlan = buildToolPlan({
    base: { useMcp, useBrowserMcp, useFilesystemMcp, useSkills, useNativeWeb, useNativeArtifact, reason },
    text, intent, route, artifactKind, contextNeed: contextInfo.need,
    hasReferences: Boolean(context.hasReferences), filesystem, browserAutomation, desktopAutomation, localDevice,
    connectorAction, skillActivation, skillInstallation, useNativeWeb, useNativeArtifact,
  });
  return {
    ...(reviewMcp ? { review: 'mcp' as const } : {}),
    policy: { lane: needsTools ? 'action' : 'answer', web: webPolicy, discoverMcp, allowMcp: useMcp },
    intent, route, artifactKind, contextNeed: contextInfo.need, contextReason: contextInfo.reason,
    desktopAutomation, browserAutomation, browserIntent, filesystem, readOnlyMcpQuery, web, information, needsTools,
    tools: toolPlan, skillRoute, candidates,
  };
}

/** Ambiguous execution requests may be reviewed before any connector is loaded. */
export function needsMcpCapabilityDiscovery(mode: string, instruction: string, isolated: boolean) {
  return !isolated && ['execute', 'follow_up', 'unknown'].includes(mode)
    && !/^(?:怎么|如何|怎样|为什么|解释|介绍|说明|教我|告诉我)/.test(instruction.trim());
}

/** Resolve discovery without widening the request's execution policy. */
export function resolveAgentToolPlan(decision: AgentRequestDecision, serverIds: readonly string[]): AgentToolPlan {
  const useMcp = decision.policy.allowMcp && (decision.tools.useMcp || serverIds.length > 0);
  return { ...decision.tools, useMcp };
}

export function selectAgentContextMessages<T extends AgentIntentMessage>(messages: T[], need: AgentContextNeed) {
  if (need === 'required') return messages.slice(-10);
  if (need === 'recent') return messages.slice(-4);
  return [];
}

export function artifactRouteIsGenerated(route: AgentRequestRoute) {
  return route === 'word' || route === 'excel' || route === 'ppt' || route === 'archive' || route === 'file';
}

export function routeDeliverable(route: AgentRequestRoute, intent: AgentDeliverable): AgentDeliverable {
  if (route === 'image') return 'IMAGE';
  if (route === 'both') return 'BOTH';
  if (route === 'clarify') return 'CLARIFY';
  if (route === 'text' || artifactRouteIsGenerated(route)) return 'TEXT';
  return intent;
}

export function routeNeedsSemanticReview(decision: AgentRequestDecision) {
  if (decision.policy.lane === 'search') return false;
  const top = decision.candidates[0];
  const next = decision.candidates[1];
  if (!top || decision.route === 'clarify') return true;
  // A high-confidence non-executable decision is terminal. Reopening a
  // status report, complaint, or capability question to the semantic model
  // lets a feature noun (for example “生图”) regain tool permission and
  // recreates the very side effect this router just prevented.
  if (decision.intent.confidence === 'high' && !['execute', 'follow_up'].includes(decision.intent.mode)) return false;
  // A short contextual acknowledgement (for example “好的”) has no local
  // deliverable signal. Let the already configured cloud model resolve it
  // once against the bounded recent context instead of guessing a tool route.
  if (decision.intent.mode === 'unknown' && decision.intent.deliverable === 'OTHER' && decision.contextNeed === 'required') return true;
  return Boolean(next && top.score - next.score < 8 && !['browser', 'filesystem'].includes(top.route));
}

export type CompactPlainTurnInput = {
  isCanvasSource: boolean;
  isCanvasNodeExecution: boolean;
  isTextPolishTask: boolean;
  isReversePromptTask: boolean;
  isOneTakeVideoPromptTask: boolean;
  isCinematicDirectorTask: boolean;
  isSmartVariantPlanningTask: boolean;
  identityQuestion: boolean;
  needsWebSearch: boolean;
  browserAutomationRequest: boolean;
  filesystemRequest: boolean;
  assetDiscoveryRequest?: boolean;
  imageGenerationRequest: boolean;
  fileGenerationRequest: boolean;
  artifactGenerationRequest: boolean;
  videoDownloadRequest?: boolean;
  canvasPatchRequest: boolean;
  tools: AgentToolPlan;
};

/**
 * A conservative gate for the small prompt path. Any possibility of an
 * external side effect, search, creative delivery, or special task stays on
 * the full Agent prompt and tool pipeline.
 */
export function canUseCompactPlainTurn(input: CompactPlainTurnInput) {
  return !input.isCanvasSource
    && !input.isCanvasNodeExecution
    && !input.isTextPolishTask
    && !input.isReversePromptTask
    && !input.isOneTakeVideoPromptTask
    && !input.isCinematicDirectorTask
    && !input.isSmartVariantPlanningTask
    && !input.tools.useMcp
    && !input.tools.useSkills
    && !input.tools.useNativeWeb
    && !input.needsWebSearch
    && !input.browserAutomationRequest
    && !input.filesystemRequest
    && !input.assetDiscoveryRequest
    && !input.identityQuestion
    && !input.imageGenerationRequest
    && !input.fileGenerationRequest
    && !input.artifactGenerationRequest
    && !input.videoDownloadRequest
    && !input.canvasPatchRequest;
}

export function routeToolSummary(decision: AgentRequestDecision) {
  return {
    route: decision.route,
    policy: decision.policy,
    artifactKind: decision.artifactKind,
    contextNeed: decision.contextNeed,
    shouldSearch: decision.web.shouldSearch,
    information: decision.information,
    browserAutomation: decision.browserAutomation,
    browserIntent: decision.browserIntent,
    filesystem: decision.filesystem,
    skillRoute: decision.skillRoute,
    tools: decision.tools,
    candidates: decision.candidates.slice(0, 4),
  };
}
