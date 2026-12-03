import type { SpreadsheetInput } from '../contracts/artifact';

type Message = { role: 'user' | 'assistant'; content: string };
export type OriginalTableWorkbook = SpreadsheetInput & { filename: string; sheets: ReturnType<typeof readTables> };
type Delivery = ({ kind: 'export'; input: OriginalTableWorkbook } | { kind: 'missing_source' }) & { context: Message[] };

const excel = /(?:\bexcel\b|\bxlsx\b|电子表格)/i;
const exportAction = /(?:导出|转成|转换|保存|做成|生成|发给|发我|给我|下载|要的是|我要)/;
const existingTable = /(?:(?:上面|上述|刚才|此前|前面|原始|这[个张份]|那[个张份]|以下|下[面方])(?:的)?[^。！？\n]{0,12}(?:表|分镜|明细)|(?:原表|分镜表|分镜清单))/;
const followup = /(?:没(?:有)?(?:看[到见]|收[到着]|拿到)|(?:没有|缺少)(?:附件|明细|原表)|(?:重发|再发)(?:一下|一次|一遍|给我|附件|文件)?|重新(?:导出|生成|发)|(?:内容|文件|表格)(?:不对|不完整)|不是我要的|只有(?:摘要|汇总|说明)|(?:下载链接|附件)(?:打不开|失效|在哪))/;
const fileDemand = /(?:发给|发我|给我|要的是|我要)[^。！？\n]{0,16}(?:excel\s*文件|\.xlsx\b|xlsx\s*文件)(?:[。！？!？\s]|$)/i;
const excluded = /^(?:请问[，, ]*)?(?:如何|怎么|为什么|能否介绍|什么是|不要|不用|无需|不需要)|(?:不要|不用|无需|不需要)[^。！？\n]{0,10}(?:导出|生成|转成|excel|\.xlsx)|(?:删掉|删除|去掉|新增|增加|加一列|只保留|只导出|筛选|汇总为|合并|改成公式|替换|排序|重新编写)/i;
const quoted = /^请围绕下面引用的(?:助手回复|你的消息)继续回答。\s*<引用内容>\r?\n([\s\S]*?)\r?\n<\/引用内容>\s*用户的追问：\s*([\s\S]*)$/;
const clipped = /\r?\n\s*（内容过长，已截取前 6000 字）\s*$/;

function turnText(content: string) {
  const match = quoted.exec(content.trim());
  return { instruction: (match?.[2] ?? content).trim(), quote: match?.[1] };
}

function exportRequest(text: string, hasQuote = false) {
  const clause = text.split(/\r?\n/, 1)[0];
  return !excluded.test(clause) && excel.test(clause) && exportAction.test(clause)
    && (hasQuote || existingTable.test(clause) || /^(?:请|直接|帮我)?\s*(?:导出|保存|转换)(?:成|为)?\s*(?:excel|\.xlsx)\s*(?:格式|文件)?[。！!]*$/i.test(clause));
}

function deliveryFollowup(text: string) {
  return !excluded.test(text) && !/(?:生成|做|新建)(?:一[个份张]|新的)|(?:图片|视频|音频|\.pdf|\.docx|\.pptx)(?:附件|文件|链接)?[。！？\s]*$/i.test(text)
    && (followup.test(text) || fileDemand.test(text));
}

function tableRow(line: string) {
  const cells = line.trim().split(/(?<!\\)\|/);
  if (cells.length === 1) return null;
  if (!cells[0]) cells.shift();
  if (!cells.at(-1)) cells.pop();
  return cells.map((cell) => cell.trim().replaceAll('\\|', '|'));
}

function readTables(content: string) {
  const lines = content.split(/\r?\n/);
  const sheets: { columns: { header: string }[]; rows: string[][] }[] = [];
  for (let i = 0; i < lines.length - 2; i += 1) {
    const headers = tableRow(lines[i]);
    const divider = tableRow(lines[i + 1]);
    if (!headers?.length || divider?.length !== headers.length || !divider.every((cell) => /^:?-{3,}:?$/.test(cell))) continue;
    const rows: string[][] = [];
    for (i += 2; i < lines.length; i += 1) {
      const row = tableRow(lines[i]);
      if (!row) break;
      if (row.length !== headers.length) return [];
      rows.push(row);
    }
    i -= 1;
    if (rows.length) sheets.push({ columns: headers.map((header, index) => ({ header: header || `列${index + 1}` })), rows });
  }
  return sheets;
}

/** Resolve the original table, not model commentary written after an export attempt. */
export function selectSpreadsheetDelivery(messages: readonly Message[], intentText?: string): Delivery | null {
  const latest = messages.findLastIndex(({ role }) => role === 'user');
  if (latest < 0) return null;
  const { instruction: wrappedInstruction, quote } = turnText(messages[latest].content);
  const instruction = intentText?.trim() || wrappedInstruction;
  if (excluded.test(instruction)) return null;
  const explicit = exportRequest(instruction, quote !== undefined);
  const retry = deliveryFollowup(instruction);
  if (!explicit && !retry) return null;

  let anchor = latest;
  let priorExport = false;
  for (let i = latest - 1; i >= 0; i -= 1) {
    if (messages[i].role !== 'user') continue;
    const prior = turnText(messages[i].content);
    if (exportRequest(prior.instruction, prior.quote !== undefined)) {
      anchor = i;
      priorExport = true;
      break;
    }
    if (!deliveryFollowup(prior.instruction)) break;
  }
  if (!explicit && !priorExport) return null;
  const anchorQuote = quote ?? turnText(messages[anchor].content).quote;
  const sources = messages.slice(0, anchor).reverse();
  const requestContext = messages.slice(anchor, anchor + 1).concat(anchor === latest ? [] : [messages[latest]]);
  let candidates: Message[];
  if (anchorQuote !== undefined) {
    const prefix = anchorQuote.replace(clipped, '');
    if (prefix === anchorQuote) candidates = [{ role: 'assistant', content: anchorQuote }];
    else {
      candidates = sources.filter(({ content }) => content.trim().startsWith(prefix));
      if (new Set(candidates.map(({ content }) => content.trim())).size !== 1) candidates = [];
    }
  } else {
    const previousUser = sources.findIndex(({ role }) => role === 'user');
    candidates = [messages[anchor], ...sources.slice(0, previousUser < 0 ? undefined : previousUser + 1)];
  }
  for (const source of candidates) {
    const sheets = readTables(source.content);
    if (!sheets.length) continue;
    const context = sources.includes(source) ? [source, ...requestContext] : requestContext;
    const filename = /分镜/.test(instruction) || sheets[0].columns.some(({ header }) => /^(?:分镜|镜头|镜号)/.test(header)) ? '分镜表.xlsx' : '对话表格.xlsx';
    return { kind: 'export', input: { filename, sheets }, context };
  }
  return { kind: 'missing_source', context: requestContext };
}
