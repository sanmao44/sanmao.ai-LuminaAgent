import { zipSync } from 'fflate';
const files = ['manifest.json', 'code.js', 'ui.html', 'README.txt'] as const;
export async function downloadFigmaPlugin(fetchAsset: typeof fetch) {
  const entries: Record<string, Uint8Array> = {};
  await Promise.all(files.map(async name => {
    const response = await fetchAsset(`/figma-ae-plugin/${name}`, { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) throw new Error(`本地插件下载失败（${name}，HTTP ${response.status}）。请更新工具后重试。`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length || bytes.byteLength > (name === 'code.js' || name === 'ui.html' ? 192 * 1024 : 32 * 1024)) throw new Error(`插件文件 ${name} 为空或超过大小限制。`);
    entries[`sanmao-figma-ae-plugin/${name}`] = bytes;
  }));
  return zipSync(entries, { level: 1 });
}
