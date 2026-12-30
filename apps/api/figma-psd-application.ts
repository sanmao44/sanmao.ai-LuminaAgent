import { FIGMA_LIMIT, type DesignOptions, type DesignPorts, type ExportStatus, type FigSource, type MotionBoard } from '@/packages/contracts/figma-psd';
import { parseDesignLink, safeBoardName } from '@/packages/tool-runtime/figma-psd';

import { planMotionFolders } from '@/packages/tool-runtime/figma-motion-folders';

/** The browser renders and packages locally. No Figma credentials enter this use case. */
export async function convertDesign(input: FigSource, options: DesignOptions, ports: DesignPorts, signal: AbortSignal, report: ExportStatus) {
  signal.throwIfAborted(); report('link' in input ? '正在核对 Figma 链接并准备画板…' : '正在读取画板…');
  const sources = 'link' in input ? await ports.resolve(parseDesignLink(input.link), signal) : input.files;
  if (!sources.length || sources.length > FIGMA_LIMIT.boards) throw new Error('每次请选择 1 至 48 份画板。');
  const boards:MotionBoard[]=[], errors:string[]=[]; let total=0;
  for (const [i,source] of sources.entries()) {
    signal.throwIfAborted(); const name=safeBoardName(source.name,i);
    try {
      const progress = (message: string) => report('画板 ' + (i + 1) + '/' + sources.length + ' · ' + message);
      progress('正在读取');
      const svg = await source.read(signal, progress);
      signal.throwIfAborted();
      const board = await ports.render(svg, { ...source, name }, options, signal, progress);
      board.folders = options.organize === false ? [] : planMotionFolders(board.layers, board.width, board.height);
      signal.throwIfAborted();
      const size=board.layers.reduce((n,l)=>n+l.pixels.byteLength,board.width*board.height*4);
      if (size+total>FIGMA_LIMIT.batchBytes) throw new Error('批次超过浏览器内存预算，请用画板链接单独转换。');
      total+=size; boards.push(board);
    } catch (cause) {
      signal.throwIfAborted();
      const message=cause instanceof Error?cause.message:'无法读取，请重试。';
      if (message.length>280) throw new Error('此 SVG 画板过大，超出可用内存。请按组拆分或降低倍率。');
      errors.push(name+'：'+message);
    }
  }
  if (!boards.length) throw new Error(errors.slice(0,4).join('\n'));
  return { boards,errors };
}
