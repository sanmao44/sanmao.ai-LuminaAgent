import type { DesignPorts, MotionLayer, MotionBoard, PixelBounds } from '@/packages/contracts/figma-psd';
import { FIGMA_LIMIT } from '@/packages/contracts/figma-psd';
import { visibleBounds } from '@/packages/tool-runtime/figma-psd';
import { inspectSvg } from './svg';

function surface(w: number, h: number) {
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('浏览器无法创建画布，请降低倍率或缩小范围。');
  return ctx;
}

async function paint(ctx: CanvasRenderingContext2D, svg: string, signal: AbortSignal) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  const img = new Image();
  const abort = () => { img.src = ''; };
  signal.addEventListener('abort', abort, { once: true });
  try {
    img.src = url; await img.decode(); signal.throwIfAborted();
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.drawImage(img, 0, 0, ctx.canvas.width, ctx.canvas.height);
  } catch {
    signal.throwIfAborted(); throw new Error('浏览器无法渲染这个 SVG 部件。请在 Figma 检查嵌入资源，或改用按组拆分。');
  } finally { URL.revokeObjectURL(url); signal.removeEventListener('abort', abort); }
}

// Keep the original viewport for gradients, percentages and antialiasing. A clipped
// read is just an optimization: if its inner edges touch paint, scan the full surface.
function readLayer(ctx: CanvasRenderingContext2D, region?: PixelBounds): Pick<MotionLayer, 'bounds' | 'pixels'> | undefined {
  const { width, height } = ctx.canvas;
  const area = region || { left: 0, top: 0, width, height };
  const rgba = ctx.getImageData(area.left, area.top, area.width, area.height).data;
  const local = visibleBounds(rgba, area.width, area.height);
  if (region && (!local ||
    (area.left > 0 && !local.left) || (area.top > 0 && !local.top) ||
    (area.left + area.width < width && local.left + local.width === area.width) ||
    (area.top + area.height < height && local.top + local.height === area.height))) return readLayer(ctx);
  if (!local) return;
  const bounds = { ...local, left: local.left + area.left, top: local.top + area.top };
  const stride = local.width * 4, length = stride * local.height;
  const pixels = length === rgba.length ? rgba : new Uint8ClampedArray(length);
  if (pixels !== rgba) {
    for (let row = 0; row < local.height; row++) {
      const start = ((row + local.top) * area.width + local.left) * 4;
      pixels.set(rgba.subarray(start, start + stride), row * stride);
    }
  }
  return { bounds, pixels };
}

export const renderBoard: DesignPorts['render'] = async (svg, source, options, signal, report) => {
  const { width, height, parts, serialize, warnings } = inspectSvg(svg, source.root, options);
  const ctx = surface(width, height);
  const layers: MotionLayer[] = [];
  let byteCount = 0;
  try {
    for (const [i, part] of parts.entries()) {
      signal.throwIfAborted(); report(`渲染 ${i + 1} / ${parts.length}`);
      await paint(ctx, serialize(part.item), signal);
      const channel = readLayer(ctx, part.rasterBounds);
      if (!channel) continue;
      byteCount += channel.pixels.byteLength;
      if (byteCount > FIGMA_LIMIT.layerBytes) throw new Error('分层数据超过 160 MB，请改为 1× 或按组拆分。');
      const name = String(layers.length + 1).padStart(3, '0') + '  ' + part.name;
      layers.push({ name, ...channel, text: part.text, section: part.section, image: part.image });
      if ((i + 1) % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
  } finally { ctx.canvas.width = 0; }
  if (!layers.length) throw new Error('没有可见图层。请检查画板内容、隐藏状态和裁切区域。');
  if (layers.length === 1) warnings.add('只检测到 1 个可见部件，无法还原已合并的图片内部结构。');
  return { name: source.name, width, height, layers, warnings: [...warnings] };
};

export function drawBoard(canvas: HTMLCanvasElement, board: MotionBoard, hidden: ReadonlySet<number>) {
  canvas.width = board.width; canvas.height = board.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器画布不可用。');
  const tmp = surface(1, 1);
  try {
    board.layers.forEach(({ pixels, bounds: b }, i) => {
      if (hidden.has(i)) return;
      tmp.canvas.width = b.width; tmp.canvas.height = b.height;
      const raw = tmp.createImageData(b.width, b.height); raw.data.set(pixels);
      tmp.putImageData(raw, 0, 0); ctx.drawImage(tmp.canvas, b.left, b.top);
    });
  } finally { tmp.canvas.width = 0; }
  return ctx;
}
