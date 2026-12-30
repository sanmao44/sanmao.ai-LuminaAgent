import type { FigmaAssetPort } from '@/packages/contracts/figma-psd';
import { renderUrl } from '@/packages/tool-runtime/figma-asset';

export async function requestFigmaAsset(value: string, signal: AbortSignal, download: FigmaAssetPort) {
  let url: string;
  try { url = renderUrl(value, true); }
  catch { return { status: 400 } as const; }
  return download(url, signal);
}
