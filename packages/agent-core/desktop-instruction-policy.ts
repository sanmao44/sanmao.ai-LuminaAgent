type DesktopIntentMatch = RegExpMatchArray & { index: number };

export type DesktopInstructionPolicy = {
  inputRequested: boolean;
  inputExplicitlyForbidden: boolean;
  requestedInputText: string | null;
  screenshotRequested: boolean;
  screenshotExplicitlyForbidden: boolean;
  openOnlyRequested: boolean;
};

export type DesktopCompletionGap = 'input' | 'input-mismatch' | 'action-failed' | 'verify' | 'observation-mismatch' | '';

export type DesktopExecutionEvidence = {
  name: string;
  readOnly: boolean;
  ok: boolean;
  /** HCU aliases share one tool name, so action arguments identify their operation. */
  typing?: boolean;
  observation?: boolean;
  screenshot?: boolean;
  fullScreenshot?: boolean;
  /** A successful application launch is a concrete completion signal for an open-only request. */
  appLaunch?: boolean;
  inputMatchesRequestedText?: boolean;
  observationShowsRequestedText?: boolean;
};

export function normalizeDesktopToolName(toolName: string): string {
  const normalized = toolName.toLowerCase().replace(/[^a-z]/g, '');
  if (normalized.startsWith('windows')) return normalized.slice('windows'.length);
  return normalized.startsWith('desktop') ? normalized.slice('desktop'.length) : normalized;
}

export function isDesktopAutomationCatalog(catalogId: string | undefined): boolean {
  return catalogId === 'windows-mcp' || catalogId === 'computer-use';
}

function hcuActions(args: unknown): Array<Record<string, unknown>> {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return [];
  const actions = (args as Record<string, unknown>).actions;
  return Array.isArray(actions)
    ? actions.filter((action): action is Record<string, unknown> => Boolean(action) && typeof action === 'object' && !Array.isArray(action))
    : [];
}

export function isDesktopTypingTool(toolName: string, args?: unknown): boolean {
  const normalizedName = normalizeDesktopToolName(toolName);
  if (/^(?:type|fill|sendkeys|keyboardtype|keyboardinput)$/.test(normalizedName)) return true;
  return normalizedName === 'axact' || normalizedName === 'guiact'
    ? hcuActions(args).some((action) => action.type === 'type' || action.type === 'set_value')
    : false;
}

export function desktopInputMatchesRequestedText(toolName: string, args: unknown, requestedText: string): boolean {
  if (!isDesktopTypingTool(toolName, args) || !args || typeof args !== 'object' || Array.isArray(args)) return false;
  const normalizedName = normalizeDesktopToolName(toolName);
  if (normalizedName === 'axact' || normalizedName === 'guiact') {
    return hcuActions(args).some((action) => action.type === 'type' && action.text === requestedText
      || action.type === 'set_value' && action.value === requestedText);
  }
  const field = normalizedName === 'fill' ? 'value' : 'text';
  return (args as Record<string, unknown>)[field] === requestedText;
}

export function isDesktopObservationTool(toolName: string, args?: unknown): boolean {
  const normalizedName = normalizeDesktopToolName(toolName);
  if (/^(?:snapshot|screenshot|waitfor)$/.test(normalizedName)) return true;
  if (normalizedName === 'axobserve') return Boolean(args && typeof args === 'object' && !Array.isArray(args)
    && ['apps', 'observe', 'find'].includes(String((args as Record<string, unknown>).mode)));
  return normalizedName === 'guiobserve'
    && hcuActions(args).length === 1
    && ['screenshot', 'zoom'].includes(String(hcuActions(args)[0].type));
}

export function isDesktopAppLaunchTool(toolName: string, args: unknown): boolean {
  const normalizedName = normalizeDesktopToolName(toolName);
  if (normalizedName === 'launch') return true;
  if (normalizedName !== 'app' || !args || typeof args !== 'object' || Array.isArray(args)) return false;
  const mode = (args as Record<string, unknown>).mode;
  return mode === 'launch' || mode === 'launch_executable';
}

const DESKTOP_INPUT_PATTERN = /(?:输入(?!法|设置)|键入|打字|录入|填写|(?:^|[^a-z0-9_])(?:type(?:\s+in)?|typing|enter(?:ing)?\s+(?:(?:any|some|the|a)\s+)?(?:text|anything|content|a\s+message)|input(?:ting)?\s+(?:(?:any|some)\s+)?(?:text|anything|content|a\s+message))(?=$|[^a-z0-9_]))/ig;
const DESKTOP_CAPTURE_PATTERN = /(?:屏幕截图|截图|截屏|screenshot|screen\s*shot|screen\s*capture|capture\s+(?:the\s+)?screen)/ig;
const INTENT_CLAUSE_BOUNDARY = /[\n。！？；，,.!?;:]|\b(?:but|however|yet)\b|但是|不过|但/i;
const COORDINATED_INTENT = /^\s*[,，]?\s*(?:and|or|nor|and\/or|和|或|或者|以及|并且|及|、)\s*$/i;
const CHINESE_INTENT_NEGATION = /(?:请)?(?:不要|请勿|切勿|禁止|严禁|不准|避免|无需|不需要|不必|不用|不想|不|别)(?:任何|再|给我|帮我|去|进行|获取|拍|制作|截取|做)?\s*$/i;
const ENGLISH_INTENT_NEGATION = /(?:\b(?:please\s+)?(?:do\s+not|don['’]t|dont|must\s+not|mustn['’]t|should\s+not|shouldn['’]t|never|avoid)|\bnot|\bno(?:\s+(?:(?:need|reason)\s+to))?|\bwithout)\s*(?:(?:ever|need(?:\s+to)?|take|taking|type|typing|enter(?:ing)?|input(?:ting)?|capture|capturing|get|getting|make|making|snap|snapping)\s+)*(?:(?:a|the|any|some)\s+)?$/i;

const OPEN_ONLY_INSTRUCTION = /^(?:(?:请|麻烦|帮我|帮忙|为我|please|can\s+you|could\s+you|kindly|help\s+me)\s*)*(?:打开|启动|运行|open|launch)\s*([\p{L}\p{N}][\p{L}\p{N}\p{M}\s._-]{0,79}?)(?:一下|吧)?[。.!！]?$/iu;
const ADDITIONAL_DESKTOP_ACTION = /(?:然后|接着|之后|同时|并且|并|再|截图|截屏|输入|键入|点击|单击|选择|安装|下载|检查|验证|修复|填写|提交|修改|调整|保存|删除|复制|移动|搜索|浏览|\b(?:and|then|also|after\s+that)\b)/iu;

export function isDesktopOpenOnlyInstruction(instruction: string): boolean {
  const text = instruction.trim().replace(/\s+/gu, ' ');
  const match = OPEN_ONLY_INSTRUCTION.exec(text);
  const target = match?.[1]?.trim();
  return Boolean(target && !ADDITIONAL_DESKTOP_ACTION.test(target));
}

function classifyLatestIntent(instruction: string, pattern: RegExp) {
  const matches = [...instruction.matchAll(pattern)] as DesktopIntentMatch[];
  let previousEnd = -1;
  let previousWasNegated: boolean = false;
  let latestWasNegated: boolean = false;

  for (const match of matches) {
    const prefix = instruction.slice(0, match.index);
    const clause = prefix.split(INTENT_CLAUSE_BOUNDARY).at(-1) || '';
    const betweenMatches = instruction.slice(previousEnd, match.index);
    const coordinatedNegation: boolean = previousWasNegated && COORDINATED_INTENT.test(betweenMatches);
    latestWasNegated = CHINESE_INTENT_NEGATION.test(clause) || ENGLISH_INTENT_NEGATION.test(clause) || coordinatedNegation;
    previousEnd = match.index + match[0].length;
    previousWasNegated = latestWasNegated;
  }

  return {
    requested: matches.length > 0 && !latestWasNegated,
    explicitlyForbidden: matches.length > 0 && latestWasNegated,
  };
}

export function classifyDesktopInstruction(instruction: string): DesktopInstructionPolicy {
  const input = classifyLatestIntent(instruction, DESKTOP_INPUT_PATTERN);
  const screenshot = classifyLatestIntent(instruction, DESKTOP_CAPTURE_PATTERN);
  return {
    inputRequested: input.requested,
    inputExplicitlyForbidden: input.explicitlyForbidden,
    requestedInputText: input.requested ? extractDesktopRequestedInputText(instruction) : null,
    screenshotRequested: screenshot.requested,
    screenshotExplicitlyForbidden: screenshot.explicitlyForbidden,
    openOnlyRequested: isDesktopOpenOnlyInstruction(instruction),
  };
}

export function desktopCompletionGap(input: {
  active: boolean;
  inputRequested: boolean;
  requestedInputText: string | null;
  screenshotRequested: boolean;
  screenshotExplicitlyForbidden: boolean;
  openOnlyRequested: boolean;
  evidence: readonly DesktopExecutionEvidence[];
}): DesktopCompletionGap {
  if (!input.active) return '';
  if (input.evidence.some((tool) => !tool.readOnly && !tool.ok)) return 'action-failed';
  const typingUses = input.evidence.filter((tool) => tool.ok && (tool.typing === true || isDesktopTypingTool(tool.name)));
  if (input.inputRequested && !typingUses.length) return 'input';
  if (input.requestedInputText !== null && typingUses.at(-1)?.inputMatchesRequestedText !== true) return 'input-mismatch';

  const lastActionIndex = input.evidence.findLastIndex((tool) => !tool.readOnly);
  const actionEvidence = input.evidence.filter((tool) => !tool.readOnly);
  // Opening an application is the requested state change itself. Requiring a
  // second desktop observation for this narrow case creates an unnecessary
  // model round trip and can leave the request looking stuck after App returns
  // a successful launch result. Clicks, typing, and other writes still require
  // a fresh observation below.
  if (input.openOnlyRequested
    && !input.inputRequested
    && !input.screenshotRequested
    && actionEvidence.length > 0
    && actionEvidence.every((tool) => tool.appLaunch === true)) return '';

  const freshObservations = input.evidence.filter((tool, index) => {
    if (!tool.ok || !tool.readOnly || (lastActionIndex >= 0 && index <= lastActionIndex)) return false;
    const normalizedName = normalizeDesktopToolName(tool.name);
    const isScreenshot = tool.screenshot === true || normalizedName === 'screenshot';
    const isFullScreenshot = tool.fullScreenshot === true || (tool.fullScreenshot === undefined && normalizedName === 'screenshot');
    const isObservation = tool.observation === true || /^(?:snapshot|screenshot|waitfor)$/.test(normalizedName);
    if (input.screenshotRequested) return isObservation && isFullScreenshot;
    if (input.screenshotExplicitlyForbidden) return isObservation && !isScreenshot;
    return isObservation;
  });
  if (!freshObservations.length) return 'verify';
  if (input.requestedInputText !== null && !freshObservations.some((tool) => tool.observationShowsRequestedText === true)) return 'observation-mismatch';
  return '';
}

function extractDesktopRequestedInputText(instruction: string): string | null {
  const matches = [...instruction.matchAll(DESKTOP_INPUT_PATTERN)] as DesktopIntentMatch[];
  const latest = matches.at(-1);
  if (!latest || classifyLatestIntent(instruction, DESKTOP_INPUT_PATTERN).requested !== true) return null;

  const remainder = instruction.slice(latest.index + latest[0].length);
  const quotePairs = [[34, 34], [39, 39], [96, 96], [0x201c, 0x201d], [0x2018, 0x2019], [0x300c, 0x300d], [0x300e, 0x300f]]
    .map(([open, close]) => [String.fromCharCode(open), String.fromCharCode(close)] as const);
  const quotedLiterals: Array<{ start: number; text: string }> = [];
  for (const [open, close] of quotePairs) {
    let searchFrom = 0;
    while (searchFrom < remainder.length) {
      const openAt = remainder.indexOf(open, searchFrom);
      if (openAt < 0) break;
      const textStart = openAt + open.length;
      const closeAt = remainder.indexOf(close, textStart);
      if (closeAt < 0) break;
      if (closeAt > textStart) quotedLiterals.push({ start: openAt, text: remainder.slice(textStart, closeAt) });
      searchFrom = closeAt + close.length;
    }
  }
  if (quotedLiterals.length !== 1) return null;
  return quotedLiterals[0].text;
}

export function isDesktopTextInputTool(toolName: string, args: unknown): boolean {
  const normalizedName = normalizeDesktopToolName(toolName);
  if (/^(?:type|fill|sendkeys|keyboardtype|keyboardinput|keyboardwrite|multiedit|clipboard)$/.test(normalizedName)) return true;
  if (normalizedName === 'axact' || normalizedName === 'guiact') {
    return hcuActions(args).some((action) => {
      if (action.type === 'type' || action.type === 'set_value') return true;
      if (action.type !== 'keypress') return false;
      const keys = Array.isArray(action.keys) ? action.keys.map((key) => String(key).toLowerCase().replace(/[^a-z]/g, '')) : [];
      return (keys.includes('v') && keys.some((key) => ['ctrl', 'control', 'cmd', 'meta', 'super', 'win', 'windows'].includes(key)))
        || (keys.includes('insert') && keys.includes('shift'));
    });
  }
  if (normalizedName !== 'shortcut') return false;

  const shortcut = JSON.stringify(args ?? {}).toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  return /\b(?:ctrl|control|cmd|meta|win|windows)(?:\s+(?:ctrl|control|cmd|meta|shift|win|windows))*\s+v\b|\bshift\s+insert\b|\bpaste\b/.test(shortcut);
}

export function isDesktopFullScreenshotTool(toolName: string, args?: unknown): boolean {
  const normalizedName = normalizeDesktopToolName(toolName);
  if (/^(?:screenshot|takescreenshot|capturescreenshot|screencapture|capturescreen)$/.test(normalizedName)) return true;
  if (normalizedName === 'guiobserve') return hcuActions(args).some((action) => action.type === 'screenshot');
  return normalizedName === 'axobserve' && Boolean(args && typeof args === 'object' && !Array.isArray(args)
    && ['screenshot', 'full'].includes(String((args as Record<string, unknown>).observe)));
}

export function isDesktopScreenshotTool(toolName: string, args?: unknown): boolean {
  const normalizedName = normalizeDesktopToolName(toolName);
  if (/^(?:screenshot|takescreenshot|capturescreenshot|screencapture|capturescreen)$/.test(normalizedName)) return true;
  if (normalizedName === 'guiact') return true;
  if (normalizedName === 'guiobserve') return hcuActions(args).some((action) => action.type === 'screenshot' || action.type === 'zoom');
  return normalizedName === 'axobserve' && Boolean(args && typeof args === 'object' && !Array.isArray(args)
    && ['screenshot', 'full'].includes(String((args as Record<string, unknown>).observe)));
}

/** Re-checks explicit desktop restrictions at every execution boundary. */
export function desktopInstructionToolDenial(input: {
  instruction: string;
  catalogId: string | undefined;
  toolName: string;
  args: unknown;
}): string | null {
  if (!isDesktopAutomationCatalog(input.catalogId)) return null;

  const policy = classifyDesktopInstruction(input.instruction);
  if (policy.inputExplicitlyForbidden && isDesktopTextInputTool(input.toolName, input.args)) {
    return '用户明确禁止输入文字，因此桌面输入工具没有执行。请勿改用其他工具输入或粘贴文字。';
  }
  if (policy.screenshotExplicitlyForbidden && isDesktopScreenshotTool(input.toolName, input.args)) {
    return '用户明确禁止截图，因此 Screenshot 工具没有执行。请用 Snapshot 或 WaitFor 核验桌面操作。';
  }
  return null;
}
