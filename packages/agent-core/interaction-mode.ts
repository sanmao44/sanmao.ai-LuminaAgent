import type { AgentIntentDecision, AgentInteractionMode } from '../contracts/planning';

const PROJECT_REFERENCE = /(?:当前|这个|该|本(?:地)?)\s*(?:项目|仓库|代码|软件|程序|应用|工程|测试|构建|脚本|工具)|(?:项目|仓库|代码|软件|程序|应用|工程|project|repository|codebase|software|application|app|program)/iu;
const PROJECT_CODE_SCOPE = /(?:项目|仓库|代码库|代码|源码|源代码|工作区|本地代码|工程|\b(?:current|this|selected)\s+(?:project|repo|repository|codebase|workspace|source\s+code)\b)/iu;
const PROJECT_ISSUE_SCOPE = /(?:\bbug\b|缺陷|问题|故障|失败|报错|错误|异常|崩溃|闪退|打不开|跑不起来|无法启动|上传|下载|构建|启动|\b(?:upload|build|startup|crash|error|failure)\b)/iu;
const PROJECT_REPAIR_ACTION = /(?:修复|修补|修好|修正|修一下|怎么修|改正|解决|复跑|重跑|重新运行|运行测试|跑测试|fix|repair|resolve|rerun|retest)/iu;
const LOCAL_SCOPE = /(?:本地|本机|当前项目|这个项目|该项目|项目中|仓库|代码库|工作区|文件夹|文件目录|桌面|电脑|窗口|终端|命令行|浏览器页面|本地文件|本机应用)/iu;
const LOCAL_ACTION = /(?:读取|查看|列出|修改|编辑|修复|删除|写入|新建|重命名|移动|运行|执行|测试|构建|编译|安装|启动|打开|点击|输入|截图|转换|上传|保存|排查|检查|create|edit|fix|delete|write|run|execute|test|build|install|open|click|type)/iu;
const PROJECT_CODE_ACTION = /(?:读取|查看|看看|列出|搜索|查找|修改|编辑|修复|修补|修好|改正|解决|删除|写入|新建|创建|重命名|移动|运行|执行|测试|构建|编译|安装|启动|打开|审查|排查|定位|诊断|验证|检查|read|search|find|review|inspect|edit|fix|repair|resolve|delete|write|run|execute|test|build|install|open|verify|create|implement)/iu;
const PROJECT_DIRECT_ACTION = /^(?:(?:请(?!问)|麻烦(?!问)|帮我|请你|直接|开始|please|can you|could you)\s*){0,3}(?:读取|查看|看看|列出|搜索|查找|修改|编辑|修复|修补|修好|改正|解决|删除|写入|新建|创建|重命名|移动|运行|执行|测试|构建|编译|安装|启动|打开|审查|排查|定位|诊断|验证|检查|read|search|find|review|inspect|edit|fix|repair|resolve|implement|delete|write|run|execute|test|build|install|open|verify|create)/iu;
const PROJECT_ACTION_REQUEST_LEAD = /(?:请(?!问)|麻烦(?!问)|帮我|需要你|我需要你|我想让你|请你|你来|please|can you|could you).{0,80}(?:读取|查看|看看|列出|搜索|查找|修改|编辑|修复|修补|修好|改正|解决|删除|写入|新建|创建|重命名|移动|运行|执行|测试|构建|编译|安装|启动|打开|审查|排查|定位|诊断|验证|检查|read|search|find|review|inspect|edit|fix|repair|resolve|implement|delete|write|run|execute|test|build|install|open|verify|create)/iu;
const PROJECT_INFORMATION_QUESTION = /^\s*(?:(?:请问|如何|怎么|怎样|为什么|为何|说明|解释)|(?:please\s+)?(?:explain|describe|what(?:\s+is|\s+does)?|how(?:\s+do\s+i|\s+to)?|why|tell\s+me|i\s+want\s+to\s+know)\b|(?:please\s+)?(?:can|could)\s+you\s+(?:explain|describe|tell\s+me|show\s+me|help\s+me\s+understand)\b)/iu;
const PROJECT_CODE_REQUEST_EXCLUDED = /(?:原文|示例|举例|假设|例如|引用|翻译|教程|只(?:需|要)?(?:解释|说明|告诉我|分析|给出建议)|(?:请|帮我)(?:解释|介绍|说明|教我)|我想了解|(?:不要|不能|不用|无需|禁止|不必|别)\s*(?:实际|真的|直接|自动|再)?\s*(?:运行|执行|启动|跑|调用|操作|测试|构建|检查|修复|修补|解决)|\b(?:don['’]t|do not|never|example|quote|translate|explain how)\b|^(?:(?:请|麻烦|帮我|请你)\s*)?(?:不要|禁止|别|无需|不用)(?:修改|更改|修复|修补|修好|解决|删除|写入))/iu;
const COMMAND_LINE = /(?:^|\s)(?:npm|npx|pnpm|yarn|bun|node|python(?:3)?|pip|pytest|cargo|rustc|go|dotnet|git)(?:\s|$)/iu;
const BROWSER_ACTION = /(?:打开|访问|浏览|点击|输入|滚动|登录|提交|下载|截图).{0,32}(?:网页|网址|链接|网站|浏览器|页面)|(?:网页|网址|链接|网站|浏览器|页面).{0,32}(?:打开|访问|浏览|点击|输入|滚动|登录|提交|下载|截图)/iu;
const SKILL_INSTALLATION = /(?:skill|技能).{0,40}(?:安装|导入|创建|制作|install|import|create)|(?:安装|导入|创建|制作|install|import|create).{0,40}(?:skill|技能)/iu;
const DOWNLOADABLE_ARTIFACT = /(?:生成|制作|创建|编写|导出|给我|做成|generate|create|export|write).{0,28}(?:文件|文档|word|excel|ppt|表格|html|pdf|zip|脚本文件)/iu;
const PROJECT_OUTPUT = /(?:生成|制作|创建|编写|导出|写入|保存|新建|修改|编辑|修复|删除|重命名|移动|运行|执行|测试|构建|编译|安装|create|generate|edit|fix|delete|write|run|execute|test|build|install)/iu;
const FAILURE_EVIDENCE = /(?:失败|报错|错误|异常|崩溃|闪退|没通过|未通过|无法启动|不能启动|打不开|打不开了|跑不起来|不起作用|没反应|failed|error|crash|not working)/iu;
const NEGATED_FAILURE = /(?:没有|并未|并没有|不再|没有再|未发生|不是).{0,8}(?:报错|错误|失败|崩溃|异常)|(?:不要|别|禁止|不要去|不要帮我).{0,8}(?:检查|修复|运行|修改|排查)/iu;
const EXPLICIT_WORK_EXECUTION = /(?:我(?:不只|不想|不要只).{0,20}(?:建议|方案|答复|说明|解释|文档)|(?:我)?(?:要|希望|需要)(?:你|你来|帮我|直接)?[^。！？!?]{0,20}(?:执行|落地|实施|修复|实现|下载|安装|运行|测试|创建|编写|完成|交付)|(?:请|直接|帮我|你来).{0,12}(?:执行|落地|实施|修复|实现|下载|安装|运行|测试|创建|编写|完成|交付))/iu;
const NEGATED_WORK_EXECUTION = /(?:不要|别|禁止|暂不|先不)\s*(?:(?:直接|去|帮我)\s*)?(?:执行|落地|实施|修复|实现|下载|安装|运行|测试|创建|编写|完成|交付)/iu;
const EXPLICIT_PLAN_ACTION = /(?:制定|生成|整理|列出|提供|给出|给我|输出|拟定|规划|编制|安排|写出|做出|形成|设计|create|generate|prepare|draft|outline)/iu;
const EXPLICIT_PLAN_OBJECT = /(?:(?:执行|实施|项目|任务|工作|修复|交付|开发)?计划(?:表|草案|方案)?(?!模式|功能|按钮)|(?:执行|实施|项目|任务|工作|修复|交付|开发)方案|(?:execution|implementation|project|task|work)\s+plan)/iu;
const EXPLICIT_PLAN_NEGATION = /(?:不要|别|无需|不需要|禁止|停止|取消|暂不|先不)\s*(?:再\s*)?(?:制定|生成|整理|列出|提供|给出|给我|输出|拟定|规划|编制|安排|写出|做出|形成|设计|create|generate|prepare|draft|outline)[^。！？!?]{0,16}(?:计划|方案)/iu;
const EXPLICIT_PLAN_QUESTION = /^\s*(?:请问|什么是|为什么|为何|如何理解|如何使用|怎么理解|怎样理解|我想(?:了解|知道)|是否|要不要|需不需要|有没有必要|计划(?:模式)?(?:是|怎么|如何|为什么)|(?:what\s+is|why|how\s+(?:do|does|to)|should\s+we)\b)/iu;

/** Detect an explicit request to receive a plan before any execution starts. */
export function isAgentExplicitPlanRequest(input: string) {
  const instruction = String(input || '').replace(/\s+/gu, ' ').trim();
  return Boolean(instruction)
    && !EXPLICIT_PLAN_NEGATION.test(instruction)
    && !EXPLICIT_PLAN_QUESTION.test(instruction)
    && EXPLICIT_PLAN_ACTION.test(instruction)
    && EXPLICIT_PLAN_OBJECT.test(instruction);
}

/** Keep explicit, project-scoped code work in the execution lane in work mode. */
export function isAgentExplicitProjectCodeWorkRequest(input: string, projectWritable = false) {
  const instruction = String(input || '').replace(/\s+/gu, ' ').trim();
  const projectScopedRepair = projectWritable
    && PROJECT_ISSUE_SCOPE.test(instruction)
    && PROJECT_REPAIR_ACTION.test(instruction);
  const explicitAction = PROJECT_DIRECT_ACTION.test(instruction)
    || PROJECT_ACTION_REQUEST_LEAD.test(instruction)
    || projectScopedRepair;
  const quoted = ['「', '『', '“', '"', "'", String.fromCharCode(96)].some((prefix) => instruction.startsWith(prefix));
  return Boolean(instruction)
    && (PROJECT_CODE_SCOPE.test(instruction) || projectScopedRepair)
    && explicitAction
    && (PROJECT_CODE_ACTION.test(instruction) || projectScopedRepair)
    && !PROJECT_INFORMATION_QUESTION.test(instruction)
    && !quoted
    && !PROJECT_CODE_REQUEST_EXCLUDED.test(instruction);
}

/** A writable project grant plus concrete failure evidence turns terse Work-mode reports into diagnosis tasks. */
export function applyAgentInteractionMode(input: {
  mode: AgentInteractionMode;
  intent: AgentIntentDecision;
  instruction: string;
  projectWritable: boolean;
}): AgentIntentDecision {
  const { mode, intent, instruction, projectWritable } = input;
  if (mode === 'conversation') {
    const localOperation = BROWSER_ACTION.test(instruction)
      || SKILL_INSTALLATION.test(instruction)
      || (LOCAL_SCOPE.test(instruction) && LOCAL_ACTION.test(instruction))
      || (COMMAND_LINE.test(instruction) && /(?:运行|执行|安装|测试|构建|修复|run|execute|install|test|build|fix)/iu.test(instruction));
    const projectScoped = /(?:当前项目|这个项目|该项目|项目中|代码库|仓库|工作区|本地文件|本机文件)/iu.test(instruction);
    const projectMutation = projectScoped && PROJECT_OUTPUT.test(instruction);
    const explicitArtifact = DOWNLOADABLE_ARTIFACT.test(instruction) && !projectScoped;
    if ((localOperation || projectMutation) && !explicitArtifact
      && intent.deliverable !== 'IMAGE' && intent.deliverable !== 'BOTH') {
      return {
        ...intent,
        deliverable: 'OTHER',
        mode: 'discuss',
        confidence: 'high',
        label: '对话说明',
        summary: '对话模式会说明处理方式，不会操作项目、命令、窗口或浏览器。',
        reason: '对话模式将本地或界面操作请求转为说明，未调用执行工具。',
        signals: [...new Set([...intent.signals, '对话模式限制执行'])],
      };
    }
    return intent;
  }
  if (mode === 'work' && projectWritable
    && isAgentExplicitProjectCodeWorkRequest(instruction, projectWritable)) {
    return {
      ...intent,
      mode: 'execute',
      confidence: 'high',
      reason: '工作模式识别到已授权项目中的明确修复或代码操作委托，进入项目工具路由。',
      signals: [...new Set([...intent.signals, '工作模式项目执行委托'])],
    };
  }
  if (mode === 'work' && EXPLICIT_WORK_EXECUTION.test(instruction)
    && !PROJECT_INFORMATION_QUESTION.test(instruction) && !NEGATED_WORK_EXECUTION.test(instruction)) {
    return {
      ...intent,
      mode: 'execute',
      confidence: 'high',
      reason: '工作模式收到明确的执行或落地委托，进入已授权工具路由。',
      signals: [...new Set([...intent.signals, '工作模式明确执行委托'])],
    };
  }
  if (mode !== 'work' || !projectWritable || !PROJECT_REFERENCE.test(instruction)
    || !FAILURE_EVIDENCE.test(instruction) || NEGATED_FAILURE.test(instruction)
    || intent.mode === 'execute' || intent.mode === 'follow_up'
    || intent.mode === 'ask' || intent.mode === 'discuss') return intent;
  return {
    ...intent,
    mode: 'execute',
    confidence: 'high',
    reason: '工作模式将当前授权项目中的故障描述交给诊断与验证流程。',
    signals: [...new Set([...intent.signals, '工作模式项目故障'])],
  };
}

export function isWorkModeProjectIncident(input: string) {
  return PROJECT_REFERENCE.test(input) && FAILURE_EVIDENCE.test(input) && !NEGATED_FAILURE.test(input);
}

/** Plan mode reads a project only when the user explicitly asks to inspect existing project content. */
export function isAgentPlanModeProjectRequest(input: string) {
  const instruction = String(input || '').replace(/\s+/gu, ' ').trim();
  const inspectionBeforeScope = /(?:读取|查看|检查|审查|分析|梳理|定位|诊断|排查|评估|review|inspect|analy[sz]e|debug|troubleshoot)\s*(?:一下\s*)?(?:(?:当前|现有|已有|这个|该|本地)\s*)?(?:项目|仓库|代码库|代码|源码|源代码|工作区|project|repository|repo|codebase)(?:的|中|内容|结构)?/iu;
  const scopeBeforeInspection = /(?:当前|现有|已有|这个|该|本地)?\s*(?:项目|仓库|代码库|代码|源码|源代码|工作区|project|repository|repo|codebase)(?:的|中|内容|结构|代码|文件|目录|现状|状态)?[^。！？!?、，,；;]{0,12}(?:读取|查看|检查|审查|分析|梳理|定位|诊断|排查|评估|review|inspect|analy[sz]e|debug|troubleshoot)/iu;
  return inspectionBeforeScope.test(instruction) || scopeBeforeInspection.test(instruction);
}

/** Plan mode can only execute the bounded, project-scoped reader. */
export function isAgentPlanModeToolAllowed(toolName: string) {
  return toolName === 'project_files_read';
}
