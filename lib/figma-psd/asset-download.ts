import { fetch as download, ProxyAgent } from 'undici';
import { FIGMA_LIMIT, type FigmaAssetPort } from '@/packages/contracts/figma-psd';
import { resolveSystemDownloadProxy } from '@/lib/video-download-network';

/** Anonymous, single-hop SVG transfer. Do not buffer an entire board in the Next process. */
export const downloadFigmaAsset: FigmaAssetPort = async (url, signal) => {
  const controller = new AbortController();
  const idle = () => controller.abort();
  const deadline = () => setTimeout(idle, 45_000);
  let timer = deadline();
  let dispatcher: ProxyAgent | undefined;
  const close = () => {
    clearTimeout(timer);
    signal.removeEventListener('abort', idle);
    controller.abort();
    void dispatcher?.destroy().catch(() => {});
  };
  signal.addEventListener('abort', idle, { once: true });
  try {
    const proxy = await resolveSystemDownloadProxy(new URL(url));
    signal.throwIfAborted();
    if (proxy && /^https?:/.test(proxy)) dispatcher = new ProxyAgent(proxy);
    const asset = await download(url, {
      method: 'GET', redirect: 'error', credentials: 'omit', signal: controller.signal, dispatcher,
    });
    if (asset.status !== 200 || !asset.body) { close(); return { status: 502 }; }
    const size = asset.headers.has('content-encoding') ? undefined : Number(asset.headers.get('content-length')) || undefined;
    if (size && size > FIGMA_LIMIT.svg) { close(); return { status: 413 }; }
    const reader = asset.body.getReader();
    let bytes = 0;
    const stream = new ReadableStream<Uint8Array>({
      async pull(target) {
        try {
          clearTimeout(timer); timer = deadline();
          const chunk = await reader.read();
          if (chunk.done) {
            if (size && size !== bytes) throw new Error();
            target.close(); close(); return;
          }
          bytes += chunk.value.byteLength;
          if (bytes > FIGMA_LIMIT.svg) throw new Error();
          target.enqueue(chunk.value);
        } catch { close(); target.error(new Error('素材传输中断')); }
      },
      cancel: close,
    });
    return { status: 200, stream, size };
  } catch {
    const expired = controller.signal.aborted;
    close(); return { status: expired ? 504 : 502 };
  }
};
