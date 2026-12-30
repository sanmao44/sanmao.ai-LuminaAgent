import { FIGMA_LIMIT, type DesignLink, type DesignNode, type PixelBounds } from '../contracts/figma-psd';

export function parseDesignLink(input: string): DesignLink {
  let url: URL;
  const invalid = new Error('请粘贴完整的 Figma 设计链接。');
  try { url = new URL(input.trim()); } catch { throw invalid; }
  const match = /^\/(?:design|file|proto)\/([a-zA-Z0-9_-]{6,128})(?:\/|$)/.exec(url.pathname);
  if (!match || url.protocol !== 'https:' || url.username || url.password || url.port ||
    !['www.figma.com', 'figma.com'].includes(url.hostname) || url.hash) throw invalid;
  const id = url.searchParams.get('node-id') || url.searchParams.get('page-id');
  if (!id) return { key: match[1] };
  if (id.length > 180 || !/^I?\d+[:-]\d+(?:;I?\d+[:-]\d+)*$/.test(id)) throw new Error('节点编号无效，请在 Figma 重新复制链接。');
  return { key: match[1], node: id.replace(/-/g, ':') };
}

export function artboards(root: DesignNode | undefined) {
  if (!root?.id || !root.type) throw new Error('未找到所选节点，请重新复制画板链接。');
  const output: DesignNode[] = [];
  function visit(node: DesignNode) {
    if (node.visible === false || node.type === 'SLICE') return;
    if (['DOCUMENT', 'CANVAS', 'SECTION'].includes(node.type)) {
      for (const child of node.children ?? []) visit(child);
    } else output.push(node);
  }
  visit(root);
  if (!output.length) throw new Error('没有可见画板，请检查隐藏状态或换一个页面。');
  if (output.length > FIGMA_LIMIT.boards) throw new Error(`此范围含 ${output.length} 个顶层对象，超过 ${FIGMA_LIMIT.boards} 个，请复制更小范围的页面或画板链接。`);
  return output;
}

export function cleanLabel(input: string, fallback: string) {
  const label = String(input || '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\p{Bidi_Control}]/gu, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(label || fallback).slice(0, 86).join('');
}
export function safeBoardName(name: string, index: number) {
  const part = cleanLabel(name, '画板').replace(/[\\/:*?"<>|%#]/g, '_').replace(/[ .]+$/g, '');
  return `${String(index + 1).padStart(2, '0')} - ${part || '画板'}`;
}

/** Tight non-transparent layer bounds for AE's Comp – Retain Layer Sizes. */
export function visibleBounds(pixels: Uint8ClampedArray, width: number, height: number): PixelBounds | null {
  if (pixels.length !== width * height * 4 || width < 1 || height < 1) return null;
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4 + 3;
    let first = 0;
    while (first < width && !pixels[row + 4 * first]) first++;
    if (first === width) continue;
    let last = width - 1;
    while (last > first && !pixels[row + 4 * last]) last--;
    left = Math.min(left, first); right = Math.max(right, last);
    top = Math.min(top, y); bottom = y;
  }
  return right < 0 ? null : { left, top, width: right - left + 1, height: bottom - top + 1 };
}
