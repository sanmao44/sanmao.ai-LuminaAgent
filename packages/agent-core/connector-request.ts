import type { AgentConnectorSelection, AgentRequestDecision } from '../contracts/planning';
import type { McpDiscoveryIssue, McpServerConfig, McpToolMeta } from '../contracts/mcp';

type Connector = Pick<McpServerConfig, 'id' | 'name' | 'enabled' | 'catalogId' | 'pluginOrigin'>;
const normalize = (value?: string) => value?.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase() || '';
const nonAction = /(?:怎么|如何|为什么|能否|可以吗|教程|使用方法|是否|能不能|请问|(?:不要|不必|别|禁止)\s*(?:用|使用|调用|制作|做|生成|渲染|执行|提交)|无需(?:执行|调用|生成)|暂不|先不|(?:仅|只)(?:要|需|给我|输出|写|提供|做|生成)?[^。！？\n]{0,18}(?:脚本|提示词|分镜|方案|文案)|(?:生成|创作|写|制作|做)[^。！？\n]{0,32}(?:提示词|脚本|分镜|文案|方案|教程)(?:[。！.!]|$)|[?？]\s*$|\b(?:how to|do not|don't|tutorial|prompt only|explain)\b)/iu;
const action = /(?:制作|做|创作|生成|渲染|绘制|画|设计|创建|查询|查一下|查找|查出|查看|查|读取|列出|搜索|获取|同步|导出|更新|发送|提交|发布|打开|下载|上传|\b(?:make|create|generate|render|draw|list|find|check|search|read|fetch|update|send|publish|export)\b)/iu;
const mediaAction = /(?:做|制作|创作|生成|渲染|绘制|画|设计|创建|\b(?:make|create|generate|render|draw)\b)/iu;
const media = /(?:短片|成片|视频|动画|图片|图像|插画|海报|照片|音乐|音频|张图|\b(?:mp4|video|film|animation|image|photo|music|audio)\b)/iu;
const localMethod = /^(?:hyperframes(?:-cli)?(?: by heygen)?|papercraft|html5?|css3?|svg|js|javascript|typescript|webgl|three\.js|canvas|gsap|python|ffmpeg|mp4|gif|pptx?|word|excel|markdown|json|mcp|ai|3d|2d|\d+(?:p|k|fps))$/iu;

/** Read only a leading tool directive or an explicit trailing “using X” clause.
 * Never search pasted examples, assistant text, or plugin descriptions for actions. */
export function connectorDirective(text: string) {
  const input = text.trim();
  if (!input || nonAction.test(input) || input.includes('```')) return;
  const lead = /^(?:请你?|帮我|麻烦你?|直接|现在|\s)*(?:使用|调用|通过|用|\b(?:please\s+)?use\s+)\s*/iu.exec(input);
  const tail = !lead ? /^([^。！？\n]{1,200}?)\s+(?:using|via|with)\s+([a-z][\w.-]{1,48})[.!]?$/iu.exec(input) : null;
  if (!lead && !tail) return;
  const rawHead = lead ? input.slice(lead[0].length) : '';
  const protocolMarker = /^(?:mcp|model\s+context\s+protocol)\s+/iu.exec(rawHead);
  const head = protocolMarker ? rawHead.slice(protocolMarker[0].length) : rawHead;
  // A connector name can itself contain a verb (e.g. “绘画助手”). Consume a chip first.
  const chip = /^(?:「[^」\n]{1,80}」|\[[^\]\n]{1,80}\]|[\p{L}\d_. -]{1,64}?(?=插件|连接器|服务|工具|MCP\b))\s*(?:插件|连接器|服务|工具|MCP)?\s*[：:,，]?\s*/iu.exec(head);
  const offset = chip?.[0].length || 0;
  const afterChip = head.slice(offset);
  const toolQualifier = /^(?:的\s*)?[\p{L}\d_. -]{1,64}?\s*(?:工具|tool)\s*/iu.exec(afterChip);
  const actionStart = offset + (toolQualifier?.[0].length || 0);
  const actionOffset = head.slice(actionStart).search(action);
  const index = actionOffset >= 0 ? actionStart + actionOffset : -1;
  const nameEnd = toolQualifier ? offset : index;
  const match = nameEnd > 0 && nameEnd <= 100 ? /^(?:「([^」\n]{1,80})」|\[([^\]\n]{1,80})\]|([\p{L}\d][\p{L}\d_. -]{0,64}?))\s*(插件|连接器|工具|服务|MCP)?\s*[：:,，]?\s*(?:帮我|给我|请|来|直接|去|为我|再|现在|to)?\s*$/iu.exec(head.slice(0, nameEnd)) : null;
  const name = (match?.[1] || match?.[2] || match?.[3] || tail?.[2] || '').trim().replace(/\.$/u, '');
  const task = index >= 0 ? head.slice(index) : tail?.[1] || '';
  if (!name || task.search(action) !== 0 || localMethod.test(name) || /技能$/u.test(name) || !/^[\p{L}\d_. ·-]{1,80}$/u.test(name)) return;
  const generatesMedia = task.search(mediaAction) === 0 && media.test(task);
  // A registered connector can have a localized name. Unknown words such as
  // “水彩” and “参考图” are often creative directions rather than services.
  const namedMediaService = generatesMedia && /^[a-z][\w.-]{1,48}$/iu.test(name)
    && (Boolean(protocolMarker) || /^(?:使用|调用|通过|用)\s+[a-z][\w.-]+\s+/iu.test(input) || Boolean(match?.[1] || match?.[2]));
  const explicit = Boolean(namedMediaService || protocolMarker || match?.[4] || /^(?:请\s*)?调用/u.test(input) || (tail && /\bvia\b/iu.test(input)));
  return { name, instruction: input, generatesMedia, explicit };
}

export function resolveConnectorSelection(text: string, skillId: unknown, list: () => readonly Connector[]): AgentConnectorSelection | undefined {
  const directive = connectorDirective(text);
  if (!directive) return;
  const { name, instruction, generatesMedia } = directive;
  const selectedKey = typeof skillId === 'string' && /^plugin:([a-f0-9]{64})$/iu.exec(skillId)?.[1];
  if (skillId && !selectedKey) return;
  const target = normalize(name);
  const named = list().filter(server => {
    const aliases = [server.id, server.catalogId, server.name, server.pluginOrigin?.name, server.pluginOrigin?.pluginId,
      ...server.name.split(/\s+·\s+/u)];
    return aliases.some(alias => normalize(alias) === target);
  });
  const matches = selectedKey ? named.filter(server => normalize(server.pluginOrigin?.key) === normalize(selectedKey)) : named;
  // Standalone skill plugins can have no MCP component. A namesake connector cannot replace a selected one.
  if (!named.length && (!directive.explicit || selectedKey)) return;
  const active = matches.filter(server => server.enabled);
  const base = { name, instruction, generatesMedia };
  if (!active.length) return { ...base, state: matches.length ? 'disabled' : 'missing' };
  if (active.length !== 1) return { ...base, state: 'ambiguous' };
  // Dedicated adapters enforce additional browser, desktop and local path policies.
  if (['windows-mcp', 'playwright', 'filesystem'].includes(active[0].catalogId || '')) return;
  return { ...base, state: 'ready', serverId: active[0].id };
}

/** Only the actual user turn can select a connector. The Canvas snapshot and
 * client-side intent preview are context, never instructions for a side effect. */
export function connectorInstruction(content: string, canvas: boolean) {
  return (canvas ? content.split(/\r?\n\r?\n(?=\[画布上下文\](?:\r?\n|$))/u, 1)[0] : content).trim();
}

export function connectorRoute(plan: AgentRequestDecision): AgentRequestDecision {
  const reason = '本轮明确指定了外部服务，只使用该连接的已授权工具。';
  return {
    ...plan, review: undefined, route: 'chat', needsTools: true, artifactKind: 'none',
    intent: { ...plan.intent, mode: 'execute', deliverable: 'TEXT', confidence: 'high', reason },
    policy: { lane: 'action', web: 'forbid', allowMcp: true, discoverMcp: false },
    information: { source: 'external-service', needsExternalWeb: false, reason },
    desktopAutomation: false, browserAutomation: false, filesystem: false,
    browserIntent: { ...plan.browserIntent, shouldAutomate: false, steps: [], destination: '' },
    web: { shouldSearch: false, reason: 'off', query: '' },
    tools: { useMcp: true, useBrowserMcp: false, useFilesystemMcp: false, useSkills: false, useNativeArtifact: false, useNativeWeb: false, reason },
    candidates: [{ route: 'chat', score: 100, signals: [reason] }],
  };
}

/** Preflight runs before any tool call. A managed run may safely wait for configuration. */
export function connectorBlocker(selection: AgentConnectorSelection, tools: readonly McpToolMeta[], issues?: readonly McpDiscoveryIssue[], allowWrite?: boolean) {
  const name = `「${selection.name}」`;
  const instructions = {
    missing: `没有找到${name}连接。请在插件或工具面板接入该服务。`,
    disabled: `${name}已配置，但连接未启用。请在工具面板启用并测试连接。`,
    ambiguous: `有多个已启用的${name}连接。请在工具面板保留一个目标连接，避免操作错误的账号。`,
    auth: `${name}拒绝访问。请在工具面板检查账号授权或连接凭据，测试连接通过后再继续。请勿把凭据发到对话里。`,
    endpoint: `${name}的服务地址或协议不可用。请在工具面板检查连接地址并测试。`,
    timeout: `${name}的工具清单请求超时。请在工具面板测试连接。`,
    unavailable: `暂时无法获取${name}的工具清单。请在工具面板检查连接。`,
    empty: `${name}已连接，但没有提供可用工具。请检查所接入的服务。`,
    filtered: `${name}的工具不符合本轮工具范围或参数限制。请检查已启用的工具。`,
    blocked: `${name}的操作被当前权限限制。请在工具面板核对所需工具和写入授权。`,
    readonly: `${name}当前只提供只读工具，无法提交生成任务。请核对连接是否支持生成及其写入授权。`,
  };
  if (selection.state !== 'ready') return instructions[selection.state];
  const matching = tools.filter(tool => tool.serverId === selection.serverId);
  if (!matching.length) {
    const reason = issues?.find(issue => issue.serverId === selection.serverId)?.reason || 'unavailable';
    const access = selection.generatesMedia && allowWrite === false ? '该连接还处于只读状态，提交生成任务需要写入授权。' : '';
    return instructions[reason] + access;
  }
  if (!matching.some(tool => !tool.blocked)) return instructions.blocked;
  if (selection.generatesMedia && !matching.some(tool => !tool.readOnly && !tool.blocked)) return instructions.readonly;
}
