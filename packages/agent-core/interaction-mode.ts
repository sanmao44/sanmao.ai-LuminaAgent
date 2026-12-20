import type { AgentIntentDecision, AgentInteractionMode } from '../contracts/planning';

const PROJECT_REFERENCE = /(?:当前|这个|该|本(?:地)?)\s*(?:项目|仓库|代码|软件|程序|应用|工程|测试|构建|脚本|工具)|(?:项目|仓库|代码|软件|程序|应用|工程|project|repository|codebase|software|application|app|program)/iu;
const LOCAL_SCOPE = /(?:本地|本机|当前项目|这个项目|该项目|项目中|仓库|代码库|工作区|文件夹|文件目录|桌面|电脑|窗口|终端|命令行|浏览器页面|本地文件|本机应用)/iu;
const LOCAL_ACTION = /(?:读取|查看|列出|修改|编辑|修复|删除|写入|新建|重命名|移动|运行|执行|测试|构建|编译|安装|启动|打开|点击|输入|截图|转换|上传|保存|排查|检查|create|edit|fix|delete|write|run|execute|test|build|install|open|click|type)/iu;
const COMMAND_LINE = /(?:^|\s)(?:npm|npx|pnpm|yarn|bun|node|python(?:3)?|pip|pytest|cargo|rustc|go|dotnet|git)(?:\s|$)/iu;
const BROWSER_ACTION = /(?:打开|访问|浏览|点击|输入|滚动|登录|提交|下载|截图).{0,32}(?:网页|网址|链接|网站|浏览器|页面)|(?:网页|网址|链接|网站|浏览器|页面).{0,32}(?:打开|访问|浏览|点击|输入|滚动|登录|提交|下载|截图)/iu;
const SKILL_INSTALLATION = /(?:skill|技能).{0,40}(?:安装|导入|创建|制作|install|import|create)|(?:安装|导入|创建|制作|install|import|create).{0,40}(?:skill|技能)/iu;
const DOWNLOADABLE_ARTIFACT = /(?:生成|制作|创建|编写|导出|给我|做成|generate|create|export|write).{0,28}(?:文件|文档|word|excel|ppt|表格|html|pdf|zip|脚本文件)/iu;
const PROJECT_OUTPUT = /(?:生成|制作|创建|编写|导出|写入|保存|新建|修改|编辑|修复|删除|重命名|移动|运行|执行|测试|构建|编译|安装|create|generate|edit|fix|delete|write|run|execute|test|build|install)/iu;
const FAILURE_EVIDENCE = /(?:失败|报错|错误|异常|崩溃|闪退|没通过|未通过|无法启动|不能启动|打不开|打不开了|跑不起来|不起作用|没反应|failed|error|crash|not working)/iu;
const NEGATED_FAILURE = /(?:没有|并未|并没有|不再|没有再|未发生|不是).{0,8}(?:报错|错误|失败|崩溃|异常)|(?:不要|别|禁止|不要去|不要帮我).{0,8}(?:检查|修复|运行|修改|排查)/iu;
const EXPLICIT_WORK_EXECUTION = /(?:我(?:不只|不想|不要只).{0,20}(?:建议|方案|答复|说明|解释|文档)|(?:我)?(?:要|希望|需要)(?:你|你来|帮我|直接)?[^。！？!?]{0,20}(?:执行|落地|实施|修复|实现|下载|安装|运行|测试|创建|编写|完成|交付)|(?:请|直接|帮我|你来).{0,12}(?:执行|落地|实施|修复|实现|下载|安装|运行|测试|创建|编写|完成|交付))/iu;
const NEGATED_WORK_EXECUTION = /(?:不要|别|禁止|暂不|先不)\s*(?:(?:直接|去|帮我)\s*)?(?:执行|落地|实施|修复|实现|下载|安装|运行|测试|创建|编写|完成|交付)/iu;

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
  if (mode === 'work' && EXPLICIT_WORK_EXECUTION.test(instruction) && !NEGATED_WORK_EXECUTION.test(instruction)) {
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

/** Plan mode may inspect an explicitly selected project, but does not grant writes or execution. */
export function isAgentPlanModeProjectRequest(input: string) {
  return /(?:计划|规划|方案|分析|检查|审查|阅读|查看|梳理|改进|修复|开发|实现|review|inspect|analy[sz]e|plan|implement|fix|build)/iu.test(input)
    && /(?:项目|仓库|代码|软件|程序|应用|工程|功能|bug|问题|project|repository|codebase|code)/iu.test(input);
}

/** Plan mode can only execute the bounded, project-scoped reader. */
export function isAgentPlanModeToolAllowed(toolName: string) {
  return toolName === 'project_files_read';
}
