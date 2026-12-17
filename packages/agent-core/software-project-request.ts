/** Explicit requests to build a software deliverable, not to render a video about that topic. */
const SOFTWARE_ACTION = /^(?:(?:请|麻烦|直接|帮我|替我|为我|给我|我要|我想要|我需要|需要你)\s*)*(?:开发|编写|写代码|实现|搭建|构建|创建|做|制作|build|develop|implement|create|make|code)\s*(?:(?:一个|一款|个|a|an)\s*)?/iu;
const SOFTWARE_TARGET_AT_END = /(?:小工具|工具|软件|应用|程序|网站|平台|系统|转换器|转码器|\btool\b|\bsoftware\b|\bapp\b|\bprogram\b|\bwebsite\b|\bconverter\b|\btranscoder\b)\s*(?:吧|呢)?[。.!！?？]*$/iu;
const SOFTWARE_ASK_SHAPE = /^(?:如何|怎么|怎样|为什么|请问|能否|能不能|是否|how\b|why\b|can you\b|could you\b)/iu;

export function isSoftwareProjectBuildRequest(input: string) {
  const text = String(input || '').replace(/\s+/gu, ' ').trim();
  return Boolean(text) && !SOFTWARE_ASK_SHAPE.test(text)
    && SOFTWARE_ACTION.test(text) && SOFTWARE_TARGET_AT_END.test(text);
}

/** Auto-select only a single previously authorized writable root for explicit software creation. */
export function defaultWritableProjectForSoftwareBuild(input: {
  requestText: string;
  selectedProject?: string | null;
  writableProjects: readonly string[];
}) {
  if (input.selectedProject || !isSoftwareProjectBuildRequest(input.requestText)) return input.selectedProject || null;
  const unique = [...new Set(input.writableProjects.map((value) => value.trim()).filter(Boolean))];
  return unique.length === 1 ? unique[0] : null;
}
