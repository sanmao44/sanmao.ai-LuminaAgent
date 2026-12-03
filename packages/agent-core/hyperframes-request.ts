import type { HyperframesRequest } from '../contracts/local-command';

const PART = '[a-zA-Z0-9][a-zA-Z0-9_-]{0,59}';
const RESERVED = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const PROJECT = new RegExp(`^${PART}$`);
const OUTPUT = new RegExp(`^${PART}\\.mp4$`, 'i');
const INIT = new RegExp(`^(?:npx +)?hyperframes +init +(${PART}) +--example +blank$`, 'i');
const DIRECTORY = new RegExp(`^cd +(${PART})$`, 'i');
const RENDER = new RegExp(`^(?:npx +)?hyperframes +render +--output +(${PART}\\.mp4)$`, 'i');
const BLANK_VIDEO = new RegExp(`^(?:请|帮我)?(?:用|使用)\\s*HyperFrames\\s*(?:渲染|生成)\\s*空白模板[，, ]*(?:(?:输出|生成|保存为)\\s*)(${PART}\\.mp4)[。.!！]?$`, 'iu');

export function isHyperframesRequest(value: unknown): value is HyperframesRequest {
  if (!value || typeof value !== 'object') return false;
  const { project, output } = value as Partial<HyperframesRequest>;
  return typeof project === 'string' && PROJECT.test(project) && !RESERVED.test(project)
    && typeof output === 'string' && OUTPUT.test(output) && !RESERVED.test(output.slice(0, -4));
}

/** Recognize an explicit recipe without interpreting shell syntax. */
export function parseHyperframesRequest(instruction: string): HyperframesRequest | null {
  let text = instruction.trim().replace(/^用「hyperframes(?:-cli)?」技能：\s*/i, '');
  const natural = BLANK_VIDEO.exec(text)?.[1];
  if (natural) {
    const request = { project: 'blank-video', output: natural };
    return isHyperframesRequest(request) ? request : null;
  }
  const prefix = /^(?:(?:请|帮我)?(?:实际)?(?:执行|运行)(?:下面|以下|这些)?(?:的)?(?:命令)?)[：:]?\s*/u.exec(text);
  if (prefix) text = text.slice(prefix[0].length).replace(/^```(?:bash|shell|sh|powershell)?\s*\r?\n([\s\S]*?)\r?\n```$/i, '$1');
  const [init, cd, render, extra] = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (extra || !init || !cd || !render) return null;
  const project = INIT.exec(init)?.[1];
  const directory = DIRECTORY.exec(cd)?.[1];
  const output = RENDER.exec(render)?.[1];
  const request = { project, output };
  return project === directory && isHyperframesRequest(request) ? request : null;
}
