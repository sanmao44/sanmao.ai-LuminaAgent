import type { ArtworkSource, DesignLink, DesignNode } from '@/packages/contracts/figma-psd';
import { artworkReader, readFigmaApi } from './transfer';
import { artboards } from '@/packages/tool-runtime/figma-psd';

import { renderUrl } from '@/packages/tool-runtime/figma-asset';
export { renderUrl };

export async function fetchBoards({ key, node }: DesignLink, token: string, signal: AbortSignal): Promise<ArtworkSource[]> {
  if (!token.trim() || !/^[\x21-\x7e]{1,512}$/.test(token.trim())) throw new Error('请填写 Figma API 只读令牌，或改用本地 SVG。');
  async function api<T>(path: string): Promise<T> {
    const data = await readFigmaApi(path, token.trim(), signal);
    try { return JSON.parse(data) as T; } catch { throw new Error('Figma 返回的设计数据无法解析。'); }
  }
  const root = node ? (await api<{ nodes: Record<string, { document: DesignNode } | null> }>(
    `files/${key}/nodes?ids=${encodeURIComponent(node)}`)).nodes?.[node]?.document
    : (await api<{ document: DesignNode }>(`files/${key}`)).document;
  const boards = artboards(root);
  // The JSON node is the editable manuscript. Outline just the reference artwork so a missing
  // browser font cannot change the PSD or its backup layer. data-node-id joins the two.
  const params = new URLSearchParams({ ids: boards.map(b => b.id).join(','), format: 'svg', svg_include_id: 'true',
    svg_include_node_id: 'true', svg_outline_text: 'true', use_absolute_bounds: 'true', contents_only: 'true' });
  const { images } = await api<{ images: Record<string, string | null> }>(`images/${key}?${params}`);
  const download = artworkReader();
  return boards.map(root => ({ root, name: root.name, async read(signal, progress) {
    const url = images?.[root.id];
    if (!url) throw new Error('Figma 未能渲染这个画板，请检查是否为空或被限制导出。');
    return download(renderUrl(url), signal, progress);
  } }));
}
