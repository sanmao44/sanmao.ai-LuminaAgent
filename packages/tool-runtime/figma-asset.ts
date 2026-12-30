import { FIGMA_LIMIT } from '../contracts/figma-psd';

// Browser and local service validate independently. The bridge only relays known export
// buckets, not arbitrary buckets with a name beginning with "figma-".
export function renderUrl(value: string, bridge = false) {
  const invalid = new Error('Figma 返回的画板地址无效，请稍后重试或改用本地 SVG。');
  if (value.length > FIGMA_LIMIT.assetUrl || /[\s\\#]/.test(value)) throw invalid;
  let url: URL;
  try { url = new URL(value); } catch { throw invalid; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !(
    url.hostname.endsWith('.figma.com') || url.hostname.endsWith('.figmausercontent.com') ||
    /^figma-[a-z0-9-]+\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(url.hostname) ||
    (/^s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(url.hostname) && url.pathname.startsWith('/figma-'))
  )) throw invalid;
  if (bridge && url.hostname.endsWith('.amazonaws.com')) {
    const bucket = url.hostname.startsWith('s3') ? url.pathname.split('/')[1] : url.hostname.split('.')[0];
    if (!['figma-alpha-api', 'figma-beta-api', 'figma-api'].includes(bucket)) throw invalid;
  }
  return url.href;
}
