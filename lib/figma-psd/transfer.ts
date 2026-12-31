import { FIGMA_LIMIT, type ExportStatus } from '@/packages/contracts/figma-psd';

class Interrupted extends Error {}

/** Time out an idle connection, not a slow download that is still making progress. */
async function transfer(url: string, signal: AbortSignal, options: {
  token?: string; native?: boolean; progress?: ExportStatus;
}) {
  const { token, native, progress } = options;
  const controller = new AbortController();
  signal.throwIfAborted();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  const idle = token ? 120_000 : 60_000;
  let timer = setTimeout(abort, idle);
  const limit = token ? 96 * 1024 ** 2 : FIGMA_LIMIT.svg;
  const headers: Record<string, string> = {};
  if (token) headers['X-Figma-Token'] = token;
  else if (native) headers['X-Sanmao-Figma-Asset'] = 'svg';
  try {
    const response = await fetch(native ? '/api/figma-psd/asset' : url, {
      mode: native ? 'same-origin' : 'cors', credentials: native ? 'same-origin' : 'omit',
      method: native ? 'POST' : 'GET', body: native ? url : undefined,
      // Suppressing the referrer on a same-origin POST can make its Origin opaque (null).
      // Only the local relay needs a verifiable Origin. Send no referrer to API or asset hosts.
      cache: 'no-store', redirect: 'error', referrerPolicy: native ? 'same-origin' : 'no-referrer',
      signal: controller.signal, headers,
    });
    if (token && response.status === 429) {
      const wait = Number(response.headers.get('Retry-After'));
      throw new Error('Figma 接口已限流。' + (wait > 0 ? `约 ${Math.ceil(wait / 60)} 分钟后再试，` : '请稍后重试，') + '也可直接导入 SVG。');
    }
    if (token && response.status === 401) throw new Error('Figma 令牌无效或已失效（HTTP 401）。请在独立工具中点“更改”重新输入，只需 file_content:read 权限。不要把令牌发到聊天。');
    if (token && response.status === 403) throw new Error('Figma 拒绝读取（HTTP 403）。请检查令牌有 file_content:read 权限，且令牌所属账号能打开这个文件。无需把令牌发到聊天。');
    if (token && response.status === 404) throw new Error('Figma 找不到该文件，或当前账号无权读取；请检查链接、令牌所属账号和文件分享权限。');
    if (response.status === 413) throw new Error('画板文件超过大小限制，请选择单独的图层组。');
    if (!response.ok || !response.body) {
      if (!token) throw new Interrupted(`HTTP ${response.status}`);
      throw new Error(`无法读取设计（HTTP ${response.status}），请稍后重试。`);
    }
    const length = response.headers.has('content-encoding') ? 0 : Number(response.headers.get('content-length')) || 0;
    const tooLarge = () => new Error(token ? '设计数据过大，请改用单个画板的链接。' : '单张 SVG 超过 48 MB，请在 Figma 里选择较小的分组。');
    if (length > limit) throw tooLarge();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0, data = '', lastReport = -Infinity;
    while (true) {
      clearTimeout(timer);
      timer = setTimeout(abort, idle);
      const { value, done } = await reader.read();
      if (done) {
        if (length && size !== length) throw new Interrupted('下载中断');
        return data + decoder.decode();
      }
      size += value.length;
      if (size > limit) throw tooLarge();
      data += decoder.decode(value, { stream: true });
      if (progress && Date.now() - lastReport > 220) {
        lastReport = Date.now();
        const mb = (n: number) => (n / 1048576).toFixed(1);
        progress(`${native ? '本机下载' : '下载素材'} ${mb(size)}${length ? ' / ' + mb(length) : ''} MB`);
      }
    }
  } catch (error) {
    signal.throwIfAborted();
    if (controller.signal.aborted) throw new Interrupted(token ? 'Figma 接口长时间无响应，请检查网络或缩小范围。' : '连接超时');
    if (error instanceof TypeError) throw new Interrupted(token ? '无法连接 Figma 接口，请检查网络或使用本地 SVG。' : '连接中断');
    throw error;
  } finally {
    controller.abort(); clearTimeout(timer); signal.removeEventListener('abort', abort);
  }
}

export function readFigmaApi(path: string, token: string, signal: AbortSignal) {
  return transfer(`https://api.figma.com/v1/${path}`, signal, { token });
}

// Only a Figma asset URL can cross the loopback bridge; it never receives a PAT or file key.
export function artworkReader() {
  let preferNative = true;
  return async (url: string, signal: AbortSignal, progress?: ExportStatus) => {
    const local = typeof location !== 'undefined' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
      && ['http:', 'https:'].includes(location.protocol);
    const routes = local ? [preferNative, !preferNative] : [false, false];
    const failures: string[] = [];
    for (const [attempt, native] of routes.entries()) {
      signal.throwIfAborted();
      progress?.(native ? '正在通过本机下载画板…' : attempt ? '正在通过浏览器重试…' : '正在连接素材站…');
      try {
        const svg = await transfer(url, signal, { native, progress });
        if (!/<svg(?:\s|>)/i.test(svg.slice(0, 8192)) || !(/<\/svg\s*>/i.test(svg.slice(-8192)) || /<svg\b[^>]*\/>/i.test(svg.slice(0,8192)))) throw new Interrupted('SVG 下载不完整');
        preferNative = native;
        return svg;
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof Interrupted)) throw error;
        failures.push(`${native ? '本机' : '浏览器'}：${error.message}`);
      }
    }
    const tip = failures.includes('本机：HTTP 404') ? '请重新启动新版工具并打开新页面。' : '请检查素材站网络，或从 Figma 导出 SVG 后拖入。';
    throw new Error(`已读取设计，但画板素材下载失败（${failures.join('；')}）。${tip}无需更换令牌。`);
  };
}
