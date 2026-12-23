import type { AgentInteractionMode } from '../contracts/planning';
import { isAgentExplicitProjectCodeWorkRequest, isAgentSelectedProjectCodeWorkRequest, isWorkModeProjectIncident } from './interaction-mode';

/** Explicit requests to build a software deliverable, not to render a video about that topic. */
const SOFTWARE_ACTION = /^(?:(?:我想(?:要)?|我希望|我需要|请|麻烦|直接|帮我|替我|为我|给我|我要|需要你)\s*)*(?:(?:在|到)(?:当前|这个|该|本地)?(?:项目|仓库|代码库|工作区)(?:中|里)?\s*)*(?:开发|编写|撰写|写代码|写(?=\s*(?:一个|个|一款|款|一套|套))|实现|搭建|构建|创建|做|制作|build|develop|implement|create|make|code)\s*(?:(?:一个|一款|个|a|an)\s*)?/iu;
const SOFTWARE_TARGET = /(?:小工具|工具|软件|应用|程序|网站|平台|系统|转换器|转码器|\btool\b|\bsoftware\b|\bapp\b|\bprogram\b|\bwebsite\b|\bconverter\b|\btranscoder\b)/iu;
const SOFTWARE_ASK_SHAPE = /^(?:如何|怎么|怎样|为什么|请问|能否|能不能|是否|how\b|why\b|can you\b|could you\b)/iu;
const CONTENT_ABOUT_SOFTWARE = /(?:宣传|介绍|演示|教学|教程|讲解|说明|科普|广告|\bpromo(?:tional)?\b|\btutorial\b|\bexplainer\b).{0,30}(?:工具|软件|应用|程序|平台|系统|tool|software|app|program|platform|system)|(?:工具|软件|应用|程序|平台|系统|tool|software|app|program|platform|system).{0,30}(?:宣传视频|介绍视频|演示视频|教学视频|教程|讲解|说明文档|\bpromo(?:tional)? video\b|\btutorial\b)/iu;
const SOFTWARE_TARGET_AT_END = /(?:小工具|工具|软件|应用|程序|网站|平台|系统|转换器|转码器|\btool\b|\bsoftware\b|\bapp\b|\bprogram\b|\bwebsite\b|\bconverter\b|\btranscoder\b)\s*(?:吧|呢)?[。.!！?？]*$/iu;
const SOFTWARE_FEATURE_AFTER_TARGET = /(?:小工具|工具|软件|应用|程序|网站|平台|系统|转换器|转码器|\btool\b|\bsoftware\b|\bapp\b|\bprogram\b|\bwebsite\b|\bconverter\b|\btranscoder\b).{0,80}(?:能够|可以|支持|包含|具有|带有|用于|用来|处理|转换|管理|生成|导出|导入|读取|写入|部署|运行|连接|\bthat\b|\bwhich\b|\bto\b|\bwith\b)/iu;
const SOFTWARE_PURPOSE_AFTER_TARGET = /(?:[，,。；;]\s*)?(?:我(?:要|想|需要)(?:让|要|在|用)?|让|希望|方便|便于|可在|用于).{0,80}(?:启动|运行|使用|打开|部署|安装|Windows|电脑|桌面|本机|本地|一键|\bwindows\b|\bdesktop\b|\blocal\b)/iu;
const SOFTWARE_IMPROVEMENT_REQUEST = /(?:(?:^|[。！？!?；;\n])\s*(?:(?:我希望|我想|我需要|请|麻烦|直接|帮我|替我|给我|需要你)\s*)?(?:(?:把|将)\s*)?(?:我的|当前|这个|本)?\s*(?:Agent|智能体|编程)?\s*(?:平台|系统|项目|代码库|仓库|软件|程序|应用|工具|网站)\s*.{0,40}?(?:打造|改造|升级|增强|完善|优化|修复|重构|补齐|落地|实现|开发)|(?:^|[。！？!?；;\n])\s*(?:(?:我希望|我想|我需要|请|麻烦|直接|帮我|替我|给我|需要你)\s*)?(?:打造|改造|升级|增强|完善|优化|修复|重构|补齐|落地|实现|开发)\s*(?:我的|当前|这个|本)?\s*(?:Agent|智能体|编程)?\s*(?:平台|系统|项目|代码库|仓库|软件|程序|应用|工具|网站))/iu;
const PROJECT_WORK_FOLLOW_UP = /^(?:(?:都要|全部|全都|继续|好|好的|可以|对|是|行)(?:[，,。；;！!？?\s]|$)|(?:你给我|为什么给我|给我).{0,20}(?:文档|word|方案|代码).{0,12}(?:干嘛|做什么|有什么用)|(?:我装没装|我有没有装|你不知道|还要问我|不是我要|我说的是|这不是|无关|不相关|偏题|别再问|不要再问|应该直接|我需要的是)|(?:我(?:不只|不想|不要只).{0,20}(?:建议|方案|答复|说明|解释|文档))|(?:我)?(?:要|希望|需要)(?:你|你来|帮我|直接)?[^。！？!?]{0,20}(?:执行|落地|实施|修复|实现|下载|安装|运行|测试|创建|编写|完成|交付)|(?:这可?不是).{0,20}(?:对话模式|聊天模式)|(?:可是|但是|但|然而)?[^。！？!?]{0,40}(?:工作|执行)\s*模式[^。！？!?]{0,24}(?:还是|仍然|依旧|依然).{0,12}(?:不行|不工作|无法执行|不能执行|只会聊天|只会对话|没反应))/iu;

export function isSoftwareProjectBuildRequest(input: string) {
  const text = String(input || '').replace(/\s+/gu, ' ').trim();
  const improvementRequest = SOFTWARE_IMPROVEMENT_REQUEST.test(text);
  return Boolean(text) && !SOFTWARE_ASK_SHAPE.test(text)
    && !CONTENT_ABOUT_SOFTWARE.test(text)
    && (improvementRequest || (SOFTWARE_ACTION.test(text) && SOFTWARE_TARGET.test(text)
      && (SOFTWARE_TARGET_AT_END.test(text) || SOFTWARE_FEATURE_AFTER_TARGET.test(text) || SOFTWARE_PURPOSE_AFTER_TARGET.test(text))));
}

/** Recover the most recent unfinished project task after a bounded correction. */
export function priorAgentProjectWorkRequest(input: {
  requestText: string;
  messages: readonly { role: string; content: string }[];
}): string | null {
  const requestText = String(input.requestText || '').replace(/\s+/gu, ' ').trim();
  if (!PROJECT_WORK_FOLLOW_UP.test(requestText)) return null;
  const messages = Array.isArray(input.messages) ? input.messages : [];
  const userTurns = messages.flatMap((message, index) => message.role === 'user'
    ? [{ index, content: String(message.content || '') }] : []);
  const currentUser = userTurns.at(-1);
  if (!currentUser) return null;
  for (let userIndex = userTurns.length - 2; userIndex >= 0; userIndex -= 1) {
    const candidate = userTurns[userIndex];
    if (!isSoftwareProjectBuildRequest(candidate.content) && !isAgentExplicitProjectCodeWorkRequest(candidate.content)) continue;
    if (userTurns.slice(userIndex + 1, -1).some((message) => !PROJECT_WORK_FOLLOW_UP.test(message.content))) return null;
    if (!messages.slice(candidate.index + 1, currentUser.index).some((message) => message.role === 'assistant')) return null;
    return candidate.content.trim();
  }
  return null;
}

/** Preserve the software-only contract for callers that need that narrower classification. */
export function priorSoftwareProjectBuildRequest(input: {
  requestText: string;
  messages: readonly { role: string; content: string }[];
}): string | null {
  const candidate = priorAgentProjectWorkRequest(input);
  return candidate && isSoftwareProjectBuildRequest(candidate) ? candidate : null;
}

/** Auto-select one previously authorized writable root when this turn is concrete project work. */
export function defaultWritableProjectForAgentWork(input: {
  requestText: string;
  interactionMode: AgentInteractionMode;
  selectedProject?: string | null;
  grantedProject?: string | null;
  writableProjects: readonly string[];
  messages?: readonly { role: string; content: string }[];
}) {
  if (input.interactionMode === 'conversation') return null;
  if (input.selectedProject) return input.selectedProject;
  const requestText = String(input.requestText || '').trim();
  const inheritedProjectWork = input.messages?.length
    ? priorAgentProjectWorkRequest({ requestText, messages: [...input.messages, { role: 'user', content: requestText }] })
    : null;
  const softwareBuild = isSoftwareProjectBuildRequest(requestText)
    || Boolean(inheritedProjectWork && isSoftwareProjectBuildRequest(inheritedProjectWork));
  const projectCodeWorkRequest = input.interactionMode === 'work'
    && (isAgentExplicitProjectCodeWorkRequest(input.requestText)
      || isAgentSelectedProjectCodeWorkRequest({ instruction: input.requestText, interactionMode: input.interactionMode, projectWritable: true })
      || Boolean(inheritedProjectWork && isAgentExplicitProjectCodeWorkRequest(inheritedProjectWork)));
  const workModeIncident = input.interactionMode === 'work' && isWorkModeProjectIncident(input.requestText);
  if (!softwareBuild && !projectCodeWorkRequest && !workModeIncident) return null;
  const unique = [...new Set(input.writableProjects.map((value) => value.trim()).filter(Boolean))];
  if (input.grantedProject && unique.includes(input.grantedProject)) return input.grantedProject;
  return unique.length === 1 ? unique[0] : null;
}
