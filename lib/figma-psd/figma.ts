import { FIGMA_LIMIT, type ArtworkSource, type DesignLink, type DesignNode } from '@/packages/contracts/figma-psd';
import { artboards, parseDesignLink } from '@/packages/tool-runtime/figma-psd';
import { renderUrl } from '@/packages/tool-runtime/figma-asset';
import { artworkReader, readFigmaApi } from './transfer';
import { FigmaRateLimitError } from './rate-limit';
export { renderUrl };

async function api<T>(path: string, token: string, signal: AbortSignal): Promise<T> {
  const data = await readFigmaApi(path, token, signal);
  try { return JSON.parse(data) as T; } catch { throw new Error('Figma 返回的设计数据无法解析。'); }
}

async function readBoards({ key, node }: DesignLink, token: string, signal: AbortSignal) {
  const root = node ? (await api<{ nodes: Record<string, { document: DesignNode } | null> }>(
    `files/${key}/nodes?ids=${encodeURIComponent(node)}`, token, signal)).nodes?.[node]?.document
    : (await api<{ document: DesignNode }>(`files/${key}`, token, signal)).document;
  return artboards(root);
}

async function readAssets(key: string, boards: DesignNode[], token: string, signal: AbortSignal) {
  // The JSON node is the editable manuscript; data-node-id joins it to the outlined artwork.
  const params = new URLSearchParams({ ids: boards.map(b => b.id).join(','), format: 'svg', svg_include_id: 'true',
    svg_include_node_id: 'true', svg_outline_text: 'true', use_absolute_bounds: 'true', contents_only: 'true' });
  const { images } = await api<{ images: Record<string, string | null> }>(`images/${key}?${params}`, token, signal);
  const download = artworkReader();
  let remaining = FIGMA_LIMIT.svg;
  return boards.map((root): ArtworkSource => {
    const url = images?.[root.id];
    let cached: Blob | undefined;
    return { root, name: root.name, async read(signal, progress) {
      signal.throwIfAborted();
      if (!url) throw new Error('Figma 未能渲染这个画板，请检查是否为空或被限制导出。');
      if (cached) {
        const svg = await cached.text();
        signal.throwIfAborted();
        return svg;
      }
      const svg = await download(renderUrl(url), signal, progress);
      if (svg.length <= remaining) {
        const blob = new Blob([svg]);
        if (blob.size <= remaining) { cached = blob; remaining -= blob.size; }
      }
      return svg;
    } };
  });
}

type Snapshot = { ref: DesignLink; boards: DesignNode[]; sources?: ArtworkSource[]; expires: number };

/** One workbench, one credential, one recent design. No persistent storage or shared cache. */
export function createFigmaSession(credential: string, now = Date.now) {
  const token = credential.trim();
  let snapshot: Snapshot | undefined;
  let limited: FigmaRateLimitError | undefined;
  function state(ref: DesignLink) {
    if (snapshot && snapshot.expires <= now()) snapshot = undefined;
    const current = snapshot?.ref.key === ref.key && snapshot.ref.node === ref.node ? snapshot : undefined;
    return { current, limit: limited && limited.retryAt > now() ? limited : undefined };
  }
  function status(url: string) {
    try {
      const { current, limit } = state(parseDesignLink(url));
      return { cached: !!current?.sources, limit, expires: current?.expires };
    } catch { return { cached: false }; }
  }
  async function resolve(ref: DesignLink, signal: AbortSignal, refresh = false) {
    signal.throwIfAborted();
    if (!/^[\x21-\x7e]{1,512}$/.test(token)) throw new Error('请填写 Figma API 只读令牌，或改用本地保字插件。');
    const { current, limit } = state(ref);
    if (current?.sources && !refresh) return current.sources;
    if (limit) throw limit;
    try {
      const entry = current && !refresh ? current : {
        ref, boards: await readBoards(ref, token, signal), expires: now() + 30 * 60_000,
      };
      // A failure in the second request needn't cost a third. Never evict a usable copy on a failed refresh.
      if (!snapshot?.sources) snapshot = entry;
      const sources = await readAssets(ref.key, entry.boards, token, signal);
      signal.throwIfAborted();
      snapshot = { ...entry, sources };
      return sources;
    } catch (error) {
      if (error instanceof FigmaRateLimitError) {
        // Figma scopes PAT budgets by user and plan, not file key. Cool down this tab globally.
        limited = error;
      }
      throw error;
    }
  }
  return { resolve, status };
}

export function fetchBoards(ref: DesignLink, token: string, signal: AbortSignal) {
  return createFigmaSession(token).resolve(ref, signal);
}
