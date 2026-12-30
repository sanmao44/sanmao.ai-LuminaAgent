import { FIGMA_LIMIT, type ArtworkSource } from '@/packages/contracts/figma-psd';

// Keep File handles, not up to 48 decoded SVGs, in the UI. A bad file fails only its own board.
export function localSvgs(files: readonly File[]): ArtworkSource[] {
  if (!files.length || files.length > FIGMA_LIMIT.boards) throw new Error('请选择 1 至 48 个 SVG 画板。');
  return files.map(file => ({
    name: file.name.replace(/\.svg$/i, '').trim() || '画板',
    async read(signal) {
      signal.throwIfAborted();
      if (file.size > FIGMA_LIMIT.svg || !/\.svg$/i.test(file.name)) throw new Error('请使用不超过 48 MB 的 SVG 文件。');
      const svg = await file.text();
      signal.throwIfAborted();
      return svg;
    },
  }));
}
