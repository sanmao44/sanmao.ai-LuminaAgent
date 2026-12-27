import type { AgentExternalRouteDecision, AgentInformationDecision, AgentRequestDecision, AgentWebDecision, AgentWebMode } from '../contracts/planning';
import { declinesExternalLookup } from './web-intent';

export type AgentInformationRoutingSignals = {
  capabilityQuestion: boolean;
  browserAutomation: boolean;
  filesystem: boolean;
  externalAction: boolean;
  webShouldSearch: boolean;
  localDevice?: boolean;
};

const externalEntityPattern = /\b(?:openai|anthropic|google|gemini|claude|github|gitlab|api|sdk|npm|pricing|release)\b|(?:OpenAI|Anthropic|谷歌|微软|GitHub|GitLab|接口|价格|版本发布)/i;
const capabilityTopicPattern = /(?:pptx?|幻灯片|演示文稿|word|excel|表格|文档|文件|图片|生图|改图|联网|搜索|浏览器|mcp|技能|画布|模型|视频|音频|代码|zip|压缩包|工具)/i;

function capabilityTopic(text: string) {
  return text.match(capabilityTopicPattern)?.[0];
}

/**
 * Decide where an answer's authoritative information should come from.
 * Freshness is only one signal: a current-looking question about this product
 * must stay on the internal capability projection, while an outside entity
 * may use the web route.
 */
export function classifyAgentInformationSource(
  input: string,
  signals: AgentInformationRoutingSignals,
): AgentInformationDecision {
  const text = String(input || '').replace(/\s+/g, ' ').trim();
  if (signals.browserAutomation) return { source: 'browser', needsExternalWeb: false, reason: '用户要求在网页中观察或操作，信息由浏览器工具提供。' };
  if (signals.filesystem) return { source: 'local-workspace', needsExternalWeb: false, reason: '用户询问或操作本地工作区，信息由文件系统工具或当前项目提供。' };
  if (signals.externalAction) return { source: 'external-service', needsExternalWeb: false, reason: '用户指向已接入的外部服务，信息应由受控连接器提供。' };
  const externalEntity = externalEntityPattern.test(text);
  if (signals.capabilityQuestion && /^(?:什么是|啥是|何为|请问什么是|解释一下什么是)/i.test(text)) {
    return { source: 'model-knowledge', needsExternalWeb: false, reason: '问题询问稳定概念定义，不需要读取产品运行时能力。' };
  }
  if (signals.capabilityQuestion && !externalEntity) {
    const topic = capabilityTopic(text);
    return {
      source: 'internal-capability',
      needsExternalWeb: false,
      reason: '问题询问的是当前产品或助手能力，应读取运行时能力快照。',
      ...(topic ? { capabilityTopic: topic } : {}),
    };
  }
  if (signals.localDevice) return { source: 'local-device', needsExternalWeb: false, reason: '设备状态只能通过本机授权能力核实。' };
  if (signals.webShouldSearch) return { source: 'external-web', needsExternalWeb: true, reason: externalEntity ? '问题涉及外部实体的最新或可核验事实。' : '问题需要外部世界的最新或可核验事实。' };
  if (signals.capabilityQuestion) return { source: 'model-knowledge', needsExternalWeb: false, reason: '问题是一般能力或概念问答，不需要外部实时信息。' };
  return { source: /[?？]|(?:什么是|是什么|为什么|如何|怎么)/i.test(text) ? 'model-knowledge' : 'conversation', needsExternalWeb: false, reason: '当前请求不需要外部实时信息。' };
}

/** Only the proposed source can be confirmed. A classifier cannot create authority. */
export function resolveExternalReview(plan: AgentRequestDecision, decision: AgentExternalRouteDecision | null): AgentRequestDecision {
  if (!plan.review) return plan;
  const { review, ...rest } = plan;
  const confirmed = decision?.route === review;
  const reason = confirmed ? decision.reason : decision?.route === 'none' ? decision.reason : '未确认本轮需要访问的外部信息源。';
  if (confirmed && review === 'web' && plan.route === 'web' && plan.information.source === 'external-web') {
    return { ...rest, tools: { ...plan.tools, reason }, information: { ...plan.information, reason } };
  }
  const useMcp = confirmed && review === 'mcp' && plan.route === 'chat'
    && (plan.information.source === 'conversation' || plan.information.source === 'model-knowledge');
  return {
    ...rest, route: 'chat', needsTools: useMcp,
    policy: { lane: useMcp ? 'action' : 'answer', web: 'forbid', discoverMcp: useMcp, allowMcp: useMcp },
    information: { source: useMcp ? 'external-service' : 'conversation', needsExternalWeb: false, reason },
    web: { shouldSearch: false, reason: plan.web.reason === 'off' ? 'off' : 'ordinary-chat', query: '' },
    tools: { ...plan.tools, useMcp, useNativeWeb: false, reason },
    candidates: [{ route: 'chat', score: 100, signals: [reason] }],
  };
}

/** Both native and delegated search use this decision, never a model-provided query. */
export function authorizedWebSearch(plan: AgentRequestDecision, mode: AgentWebMode, excluded: boolean): AgentWebDecision {
  if (!plan.review && mode !== 'off' && !excluded && plan.policy.web === 'require'
    && !plan.policy.allowMcp && !plan.policy.discoverMcp && !plan.tools.useMcp && !plan.browserAutomation && !plan.filesystem
    && (plan.route === 'web' || plan.tools.useNativeArtifact)
    && plan.information.source === 'external-web' && plan.information.needsExternalWeb
    && plan.tools.useNativeWeb && plan.web.shouldSearch && plan.web.query.trim()) return plan.web;
  return { shouldSearch: false, query: '', reason: mode === 'off' ? 'off' : 'ordinary-chat' };
}

function promoteConfirmedWebRoute(plan: AgentRequestDecision, decision: AgentExternalRouteDecision | null,
  mode: AgentWebMode, excluded: boolean, requestedQuery: string): AgentRequestDecision | null {
  const query = String(requestedQuery || '').replace(/\s+/g, ' ').trim().slice(0, 320);
  if (decision?.route !== 'web' || mode === 'off' || excluded || !query
    || declinesExternalLookup(query)
    || (plan.route !== 'chat' && plan.route !== 'text')
    || plan.needsTools || plan.web.shouldSearch || plan.browserAutomation || plan.filesystem
    || plan.tools.useMcp || plan.tools.useBrowserMcp || plan.tools.useFilesystemMcp
    || plan.tools.useSkills || plan.tools.useNativeWeb || plan.tools.useNativeArtifact
    || plan.intent.deliverable === 'IMAGE' || plan.intent.deliverable === 'BOTH'
    || ['internal-capability', 'external-service', 'browser', 'local-workspace', 'local-device'].includes(plan.information.source)) return null;
  const reason = '决策模型确认本轮需要核验公开网页信息。';
  return {
    ...plan,
    route: 'web',
    needsTools: true,
    policy: { lane: 'search', web: 'require', discoverMcp: false, allowMcp: false },
    information: { source: 'external-web', needsExternalWeb: true, reason },
    web: { shouldSearch: true, reason: 'semantic-route', query },
    tools: {
      ...plan.tools,
      useMcp: false,
      useBrowserMcp: false,
      useFilesystemMcp: false,
      useSkills: false,
      useNativeWeb: true,
      useNativeArtifact: false,
      reason,
      operation: 'search',
      primaryTool: 'native-web',
      orderedTools: ['native-web'],
      requiredCapabilities: ['web-search'],
      sideEffect: false,
    },
    candidates: [{ route: 'web', score: 120, signals: [reason] }],
  };
}

/** Produce one plan for execution, progress, intent preview and the model's tool list. */
export function finalizeExternalRoute(plan: AgentRequestDecision, decision: AgentExternalRouteDecision | null,
  mode: AgentWebMode, excluded: boolean, requestedQuery = ''): AgentRequestDecision {
  // A dedicated task may already have replaced the original candidate with its own tool.
  const { review, ...current } = plan;
  const semanticallyPromoted = !review ? promoteConfirmedWebRoute(plan, decision, mode, excluded, requestedQuery) : null;
  const resolved = semanticallyPromoted || (!review ? plan : excluded ? current : resolveExternalReview(plan, decision));
  const web = authorizedWebSearch(resolved, mode, excluded);
  if (web.shouldSearch || (!resolved.tools.useNativeWeb && !resolved.web.shouldSearch && resolved.route !== 'web')) return resolved;
  const searchOnly = resolved.route === 'web' && resolved.policy.lane === 'search';
  const reason = '本轮不需要外部搜索。';
  return {
    ...resolved, web,
    route: resolved.route === 'web' ? 'chat' : resolved.route,
    needsTools: !searchOnly && resolved.needsTools,
    policy: { ...resolved.policy, web: 'forbid', lane: searchOnly ? 'answer' : resolved.policy.lane },
    information: resolved.information.source === 'external-web'
      ? { source: 'conversation', needsExternalWeb: false, reason } : resolved.information,
    tools: { ...resolved.tools, useNativeWeb: false, ...(searchOnly && { reason }) },
    candidates: searchOnly ? [{ route: 'chat', score: 100, signals: [reason] }] : resolved.candidates.filter(candidate => candidate.route !== 'web'),
  };
}
