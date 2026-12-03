import type { McpToolMeta } from '@/packages/contracts/mcp';
import path from 'node:path';

const TEXT_READS = new Set(['read_text_file', 'read_file']);
const DISCOVERY = new Set(['list_directory', 'list_directory_with_sizes', 'search_files']);
const FILE_TOKEN = /(?:["“「\x60]([^"”」\x60\r\n]+)["”」\x60]|([a-z0-9_~@.\-+:/\\]+\.[a-z0-9]{1,10}))/gi;
const SOURCE_NAME = /^[^<>:"/\\|?*\u0000-\u001f]+\.[a-z0-9]{1,10}$/i;

export function workspaceTextSource(tool: { mcp?: McpToolMeta; risk: string }, filesystemStdio: boolean) {
  const meta = tool.mcp;
  return filesystemStdio && meta?.readOnly && !meta.blocked && tool.risk === 'read'
    && (TEXT_READS.has(meta.toolName) || DISCOVERY.has(meta.toolName) || meta.toolName === 'list_allowed_directories') ? meta : undefined;
}

/** Only explicit file references in the input portion of the request are required. */
export function declaredWorkspaceSources(instruction: string): string[] {
  const input = instruction.split(/[，,。；;\n]\s*(?=(?:并\s*)?(?:生成|写成|交付|输出|保存|导出))|(?:并|再)(?=(?:生成|写成|交付|输出|保存|导出))/u, 1)[0];
  const filenames = [...input.matchAll(FILE_TOKEN)].map((match) => match[1] || match[2])
    .filter((file) => SOURCE_NAME.test(path.posix.basename(file.replace(/\\/g, '/'))) && !file.includes('://'));
  const grouped = input.match(/(?:目录|文件夹)\s*([a-z0-9_.-]+(?:\s*(?:和|与|及|、|,|，)\s*[a-z0-9_.-]+)+)\s*的/iu);
  const directories = grouped?.[1].split(/\s*(?:和|与|及|、|,|，)\s*/u).filter((name) => name !== '.' && name !== '..') || [];
  const required = filenames.flatMap((file) => directories.length && file === path.basename(file)
    ? directories.map((dir) => path.join(dir, file)) : [file]);
  return [...new Set(required)].slice(0, 24);
}

function localPath(value: unknown): string {
  if (typeof value !== 'string' || !path.isAbsolute(value.trim())) return '';
  return comparable(path.resolve(value.trim()));
}

function comparable(value: string): string {
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

function under(dir: string, file: string): boolean {
  const relative = path.relative(dir, file);
  return Boolean(relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function matches(file: string, request: string): boolean {
  const expected = comparable(path.normalize(request));
  return path.isAbsolute(expected) ? file === expected : file.endsWith(path.sep + expected);
}

export function workspaceReceipt(text: unknown): Record<string, unknown> {
  if (typeof text !== 'string') return {};
  try {
    const data: unknown = JSON.parse(text);
    return data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : {};
  } catch { return {}; }
}

type MissingRead = { server: string; file: string; choices: Set<string> };
type Requirement = { name: string; receipt?: string; missing?: MissingRead };

/** Match corrected paths to observed listings for the same source and server. */
function collectCandidates(result: string, discovery: string, pending: MissingRead, directory: string) {
  const parent = path.dirname(pending.file);
  if (directory !== parent && !under(parent, directory)) return;
  for (const line of result.split('\n').map((value) => value.trim())) {
    if (discovery === 'search_files') {
      const exact = localPath(line);
      if (exact && under(directory, exact) && path.basename(exact) === path.basename(pending.file)) pending.choices.add(exact);
      continue;
    }
    const entry = line.match(/^\[(DIR|FILE)\]\s+(.+)$/i);
    if (!entry || !entry[2] || entry[2] === '.' || entry[2] === '..' || /[/\\]/.test(entry[2])) continue;
    const located = localPath(path.join(directory, entry[2]));
    if (entry[1].toUpperCase() === 'DIR') pending.choices.add(`${located}${path.sep}`);
    else if (path.basename(located) === path.basename(pending.file)) pending.choices.add(located);
  }
}

export function createWorkspaceSourceTracker(required: readonly string[]) {
  const items: Requirement[] = required.map((name) => ({ name }));
  const matchRead = (server: string, file: string) => {
    const exact = items.filter(({ name }) => matches(file, name));
    if (exact.length) return exact.length === 1 ? exact[0] : undefined;
    const alternatives = items.filter(({ missing }) => missing?.server === server
      && path.basename(missing.file) === path.basename(file)
      && [...missing.choices].some((choice) => choice === file || (choice.endsWith(path.sep) && under(choice, file))));
    return alternatives.length === 1 ? alternatives[0] : undefined;
  };
  return {
    ready: () => items.length > 0 && items.every(({ receipt }) => receipt),
    missing: () => items.filter(({ receipt }) => !receipt).map(({ name }) => name),
    authorize(meta: McpToolMeta, args: Record<string, unknown>) {
      if (!TEXT_READS.has(meta.toolName)) return;
      const file = localPath(args.path);
      const candidate = file && matchRead(meta.serverId, file);
      if (!candidate) return '该路径不对应本轮要求的资料。请先检查原文件名或列出其所在目录。';
      if (Object.keys(args).some((key) => key !== 'path')) {
        return '本轮需要完整的资料，读取请只传 path。';
      }
      if (candidate.receipt) return '已取得这份资料的读取回执，请使用前面的工具结果。';
    },
    isRetry(meta: McpToolMeta, args: Record<string, unknown>) {
      const file = localPath(args.path);
      return Boolean(file && TEXT_READS.has(meta.toolName) && matchRead(meta.serverId, file)?.missing);
    },
    observe(meta: McpToolMeta, args: Record<string, unknown>, receipt: Record<string, unknown>) {
      const file = localPath(args.path);
      if (!file || receipt.source !== `MCP · ${meta.serverName}`) return;
      const content = typeof receipt.content === 'string' ? receipt.content.trim() : '';
      const hasContent = receipt.ok === true && content && content !== '（该工具没有返回文本内容）'
        && !/\n…（(?:结果|页面快照)过长已截断[，：]|\[工具结果已截断\]$/.test(content);
      if (DISCOVERY.has(meta.toolName) && hasContent) {
        for (const item of items) {
          if (!item.receipt && item.missing?.server === meta.serverId) collectCandidates(content, meta.toolName, item.missing, file);
        }
      }
      if (!TEXT_READS.has(meta.toolName)) return;
      const item = matchRead(meta.serverId, file);
      if (!item || item.receipt) return;
      if (hasContent && receipt.fileTextEvidence !== false) {
        if (!items.some((entry) => entry.receipt === file)) item.receipt = file;
      } else if (!item.missing && receipt.ok === false && /\bENOENT\b/.test(content)) {
        item.missing = { server: meta.serverId, file, choices: new Set() };
      }
    },
  };
}
