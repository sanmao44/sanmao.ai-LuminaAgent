import type { AgentLocalProjectCheck } from '../contracts/project-command';

const operations: ReadonlyArray<readonly [AgentLocalProjectCheck, RegExp]> = [
  ['typecheck', /^(?:type[ -]?check(?:ing)?|tsc\s+类型检查|(?:TypeScript\s*)?类型检查)$/iu],
  ['test', /^(?:(?:unit )?tests?|(?:单元|自动化)?测试)$/iu],
  ['lint', /^(?:lint(?:ing)?|(?:代码)?(?:规范|风格|静态)检查)$/iu],
  ['build', /^(?:build|构建|编译构建)$/iu],
  ['check', /^(?:checks?|(?:全量|完整)检查|检查)$/iu],
];

const QUOTED_TEXT = /"[^"\r\n]+"|(?<![\w])'[^'\r\n]+'|`[^`\r\n]+`|“[^”\r\n]+”|‘[^’\r\n]+’|「[^」\r\n]+」|『[^』\r\n]+』/gu;
const BARE_PATH = /(?<![\w.\/\\:@%+-])(?:[a-z]:|(?:\.{1,2}|~)?[\\/])[^\s"'`“”‘’「」『』<>|?*，。；：！？、（）【】,;!?()[\]{}]*/giu;
const PATH_LIKE = /^(?:[a-z]:|[\\/]|(?:\.{1,2}|~)(?:[\\/]|$))|^[^\s]+[\\/][^\s]+$/iu;
const PROJECT_PATH_OR_QUOTE = new RegExp(`${QUOTED_TEXT.source}|(${BARE_PATH.source})`, 'giu');

/** Preserve source offsets so a command word inside a directory is never counted as a script. */
export function scanProjectPathMentions(instruction: string) {
  const quoted: string[] = [];
  const bare: { candidate: string; end: number }[] = [];
  const commandText = instruction.replace(PROJECT_PATH_OR_QUOTE, (match, barePath: string | undefined, index: number) => {
    if (barePath !== undefined) bare.push({ candidate: match.replace(/(?<=[\p{L}\p{N}])\.$/u, ''), end: index + match.length });
    else {
      const value = match.slice(1, -1).trim();
      if (!PATH_LIKE.test(value)) return match;
      quoted.push(value);
    }
    return ' '.repeat(match.length);
  });
  return { bare, candidates: [...quoted, ...bare.map(({ candidate }) => candidate)], commandText };
}

/** Discussion, examples and explicit refusals never authorize an automatic project probe. */
export function projectExecutionExcluded(text: string) {
  const instruction = text.replace(/(?:不要|禁止|别)调用(?:文档|浏览器|图片|视频)工具/gu, '');
  return /(?:原文|示例|举例|假设|例如|引用|翻译|教程|只(?:需|要)?(?:解释|说明|告诉我|分析|给出建议)|(?:请|帮我)(?:解释|介绍|说明|教我)|我想了解|怎么(?:样)?(?:运行|执行|跑)|如何(?:运行|执行|跑)|(?:不要|不能|不用|无需|禁止|不必|别)\s*(?:实际|真的|直接|自动|再)?\s*(?:运行|执行|启动|跑|调用|操作|测试|构建|检查)|\b(?:don['’]t|do not|never|example|quote|translate|explain how)\b)/iu.test(instruction)
    || /^(?:请)?(?:不要|禁止|别|无需|不用)(?:修改|更改|删除|写入)/u.test(text.trim()) && !/(?:后|再|只|[，,。])\s*(?:请)?(?:运行|执行|检查|查看|跑)/u.test(text)
    || /^(?:[「『“"'](?:请|帮我|运行|执行|跑|修复|检查)|`(?:请|帮我|运行|执行|跑|修复|检查))/u.test(text.trim());
}

/** A receipt request can accompany a fixed check. Additional work must go to the full task loop. */
export function hasAdditionalProjectWork(before: string, after: string) {
  const extra = `${before} ${after}`.replace(/(?:不要|别|不必|禁止|无需|不用|不允许|不会)(?:再|去)?(?:创建或下载|创建|下载|修改|改动|更改|修复|编辑|删除|写入|生成|改做)/gu, '');
  return /(?:诊断|排查|排错|定位|分析|调查|审查|修复|修正|修好|解决|改正|修改|更改|更新|改动|编辑|重构|格式化|清理|删除|提交|生成报告|生成文件|写入|安装|启动|打包|部署|构建|编译|复测|重跑|重试|再跑|验证|并运行|然后执行|失败(?:时|就|后)|\b(?:fix|repair|debug|diagnose|investigate|analy[sz]e|edit|change|refactor|format|install|deploy|rerun|retest|verify|then)\b)/iu.test(extra)
    || /(?:然后|再|接着|并且|之后|同时|并|\band\b)\s*(?!请?(?:停止|结束|返回|告诉|报告|贴出|输出|显示|给出|展示|汇报|report\b|show\b))(?=\S)/iu.test(after);
}

/** Auto-execution recognizes a complete standalone request, not command words in prose. */
export function selectDirectLocalProjectCheck(input: string): AgentLocalProjectCheck | null {
  const text = input.trim();
  if (text.length > 200 || /[\r\n]/u.test(text)) return null;
  const command = text.replace(/[。！.!]+$/u, '').trim();
  const zh = /^(?:请)?\s*(?:帮我\s*)?(?:现在\s*)?(?:在\s*(?:当前|本|这个)\s*(?:项目|仓库)(?:目录)?(?:里|中|内)?\s*)?(?:运行|执行|跑|做)\s*(?:一下|下|一遍|一次)?\s*(?:(?:当前|本|这个)?\s*(?:项目|仓库)(?:的)?\s*)?(.+?)\s*(?:一下|一遍|一次)?\s*(?:吧)?$/iu;
  const en = /^(?:please\s+)?(?:run|execute)\s+(?:(?:the\s+)?(?:current\s+)?(?:project\s+)?)(.+?)(?:\s+(?:for|in)\s+(?:this|the current)\s+project)?(?:,?\s+please)?$/iu;
  const subject = (zh.exec(command)?.[1] ?? en.exec(command)?.[1] ?? '').trim();
  const literal = (subject || command).replace(/^`([^`]+)`$/u, '$1');
  const packageCommand = /^(?:npm|pnpm|yarn|bun)\s+run\s+(test|lint|build|check|typecheck)$/iu.exec(literal)?.[1];
  if (packageCommand) return packageCommand.toLowerCase() as AgentLocalProjectCheck;
  if (/^(?:npm|pnpm|yarn|bun)\s+test$/iu.test(literal)) return 'test';
  return operations.find(([, pattern]) => pattern.test(subject))?.[0] ?? null;
}
