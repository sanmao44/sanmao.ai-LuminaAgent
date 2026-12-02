import { OFFICE_PDF_SOURCE_LIMIT, isValidArtifactId, type OfficePdfSource } from '../contracts/artifact';

const OFFICE_EXTENSION = /\.(?:docx|xlsx|pptx)$/i;
const FORMAT_HINTS: Readonly<Record<string, string>> = {
  word: '.docx', docx: '.docx', 文档: '.docx', word文档: '.docx',
  excel: '.xlsx', xlsx: '.xlsx', 表格: '.xlsx', excel表格: '.xlsx',
  ppt: '.pptx', pptx: '.pptx', powerpoint: '.pptx', 幻灯片: '.pptx', 演示文稿: '.pptx',
};
const RELATIVE_SOURCE = /^(?:当前(?:聊天|对话)(?:里|中)?(?:的)?|(?:我|你)?(?:刚(?:才|刚|生成|做|发|给我)|之前|上面|上一条)(?:生成|做|发|给我)?的?|这(?:个|份|张)|那(?:个|份|张)|the\s+|this\s+|that\s+)/i;
const GENERIC_SOURCE = /^(?:文件|file)?$/i;
const CN_PDF_ACTION = '(?:转(?:换)?(?:成|为)?|导出(?:成|为)?|另存为)';
const CN_PDF_END = '\\s*pdf(?:\\s*(?:文件|格式))?(?:给我)?(?:吧)?$';
const cnWithoutSource = new RegExp(`^${CN_PDF_ACTION}${CN_PDF_END}`, 'i');
const cnActionWithSource = new RegExp(`^(.*?)${CN_PDF_ACTION}${CN_PDF_END}`, 'i');

const unquote = (text: string) => text.trim().replace(/^[《“「"'`]+|[》”」"'`]+$/g, '').trim();
const normalize = (text: string) => text.normalize('NFKC').trim().toLowerCase();
const relativeSource = (text: string) => unquote(unquote(text).replace(RELATIVE_SOURCE, ''));
const formatHint = (text: string) => {
  const key = text.replace(/\s+/g, '');
  return Object.hasOwn(FORMAT_HINTS, key) ? FORMAT_HINTS[key] : undefined;
};

/** Only a complete conversion command can run the local backend. No quoted examples, instructions, or compound tasks. */
export function parseOfficePdfRequest(instruction: string): { target: string } | null {
  const raw = instruction.trim();
  if (!raw || raw.length > 220 || /[\r\n]/.test(raw)) return null;
  const text = normalize(raw).replace(/^(?:(?:请(?:你)?|帮我|麻烦(?:你)?|直接|现在|先|please)\s*)+/i, '')
    .replace(/[。.!！]+$/, '').trim();
  if (/[?？;；，,：:]/.test(text) || /^(?:不要|不用|不必|别|无需|无须|禁止|请勿|不需要|怎么|如何|已经|已完成)/.test(text)) return null;
  if (cnWithoutSource.test(text) || /^export\s+(?:to\s+)?pdf$/i.test(text)) return { target: '' };
  const english = /^(?:convert|export)\s+(.+?)\s+(?:to|as)\s+pdf$/i.exec(text);
  if (english) return { target: unquote(english[1]) };

  const match = cnActionWithSource.exec(text);
  if (!match?.[1]) return null;
  const source = match[1].trim();
  const explicit = /^(?:把|将)\s*(.+)$/.exec(source);
  if (explicit) return { target: unquote(explicit[1]) };
  const bare = relativeSource(source);
  return OFFICE_EXTENSION.test(bare) || formatHint(bare) || GENERIC_SOURCE.test(bare) ? { target: unquote(source) } : null;
}

/** Strip paths, content, and non-Office metadata; repeated cards do not increase ambiguity. */
export function collectOfficePdfSources(values: Iterable<unknown>): OfficePdfSource[] {
  const files = new Map<string, OfficePdfSource>();
  for (const value of values) {
    if (!value || typeof value !== 'object') continue;
    const { artifactId, name } = value as Partial<OfficePdfSource>;
    if (!isValidArtifactId(artifactId) || typeof name !== 'string') continue;
    const id = artifactId.trim();
    const fileName = name.trim();
    if (fileName.length > 120 || /[\u0000-\u001f\u007f/\\]/.test(fileName) || !OFFICE_EXTENSION.test(fileName) || files.has(id)) continue;
    files.set(id, { artifactId: id, name: fileName });
    if (files.size === OFFICE_PDF_SOURCE_LIMIT) break;
  }
  return [...files.values()];
}

export function selectOfficePdfSources(target: string, files: readonly OfficePdfSource[]): OfficePdfSource[] {
  const requested = normalize(target);
  const relative = relativeSource(requested);
  if (!requested || GENERIC_SOURCE.test(relative)) return [...files];
  const named = (name: string) => {
    const filename = normalize(name);
    const stem = filename.replace(OFFICE_EXTENSION, '');
    return requested === filename || requested === stem || relative === filename || relative === stem;
  };
  // Exact filenames take precedence over a format hint like “PPT”.
  const namedMatches = files.filter(({ name }) => named(name));
  if (namedMatches.length) return namedMatches;
  const extension = formatHint(relative);
  return extension ? files.filter(({ name }) => normalize(name).endsWith(extension)) : [];
}
