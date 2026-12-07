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
