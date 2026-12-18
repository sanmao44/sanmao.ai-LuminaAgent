import type { AgentInteractionMode } from '../contracts/planning';
import { isWorkModeProjectIncident } from './interaction-mode';

/** Explicit requests to build a software deliverable, not to render a video about that topic. */
const SOFTWARE_ACTION = /^(?:(?:我想(?:要)?|我希望|我需要|请|麻烦|直接|帮我|替我|为我|给我|我要|需要你)\s*)*(?:(?:在|到)(?:当前|这个|该|本地)?(?:项目|仓库|代码库|工作区)(?:中|里)?\s*)*(?:开发|编写|撰写|写代码|写(?=\s*(?:一个|个|一款|款|一套|套))|实现|搭建|构建|创建|做|制作|build|develop|implement|create|make|code)\s*(?:(?:一个|一款|个|a|an)\s*)?/iu;
const SOFTWARE_TARGET = /(?:小工具|工具|软件|应用|程序|网站|平台|系统|转换器|转码器|\btool\b|\bsoftware\b|\bapp\b|\bprogram\b|\bwebsite\b|\bconverter\b|\btranscoder\b)/iu;
const SOFTWARE_ASK_SHAPE = /^(?:如何|怎么|怎样|为什么|请问|能否|能不能|是否|how\b|why\b|can you\b|could you\b)/iu;
const CONTENT_ABOUT_SOFTWARE = /(?:宣传|介绍|演示|教学|教程|讲解|说明|科普|广告|\bpromo(?:tional)?\b|\btutorial\b|\bexplainer\b).{0,30}(?:工具|软件|应用|程序|平台|系统|tool|software|app|program|platform|system)|(?:工具|软件|应用|程序|平台|系统|tool|software|app|program|platform|system).{0,30}(?:宣传视频|介绍视频|演示视频|教学视频|教程|讲解|说明文档|\bpromo(?:tional)? video\b|\btutorial\b)/iu;
const SOFTWARE_TARGET_AT_END = /(?:小工具|工具|软件|应用|程序|网站|平台|系统|转换器|转码器|\btool\b|\bsoftware\b|\bapp\b|\bprogram\b|\bwebsite\b|\bconverter\b|\btranscoder\b)\s*(?:吧|呢)?[。.!！?？]*$/iu;
const SOFTWARE_FEATURE_AFTER_TARGET = /(?:小工具|工具|软件|应用|程序|网站|平台|系统|转换器|转码器|\btool\b|\bsoftware\b|\bapp\b|\bprogram\b|\bwebsite\b|\bconverter\b|\btranscoder\b).{0,80}(?:能够|可以|支持|包含|具有|带有|用于|用来|处理|转换|管理|生成|导出|导入|读取|写入|部署|运行|连接|\bthat\b|\bwhich\b|\bto\b|\bwith\b)/iu;

export function isSoftwareProjectBuildRequest(input: string) {
  const text = String(input || '').replace(/\s+/gu, ' ').trim();
  return Boolean(text) && !SOFTWARE_ASK_SHAPE.test(text)
    && !CONTENT_ABOUT_SOFTWARE.test(text)
    && SOFTWARE_ACTION.test(text) && SOFTWARE_TARGET.test(text)
    && (SOFTWARE_TARGET_AT_END.test(text) || SOFTWARE_FEATURE_AFTER_TARGET.test(text));
}

/** Auto-select one previously authorized writable root when this turn is concrete project work. */
export function defaultWritableProjectForAgentWork(input: {
  requestText: string;
  interactionMode: AgentInteractionMode;
  selectedProject?: string | null;
  writableProjects: readonly string[];
}) {
  if (input.interactionMode === 'conversation') return null;
  if (input.selectedProject) return input.selectedProject;
  const softwareBuild = isSoftwareProjectBuildRequest(input.requestText);
  const workModeIncident = input.interactionMode === 'work' && isWorkModeProjectIncident(input.requestText);
  if (!softwareBuild && !workModeIncident) return null;
  const unique = [...new Set(input.writableProjects.map((value) => value.trim()).filter(Boolean))];
  return unique.length === 1 ? unique[0] : null;
}
