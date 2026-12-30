import type { DesignPorts, MotionLayer, MotionBoard } from '@/packages/contracts/figma-psd';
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

export const renderBoard: DesignPorts['render'] = async (svg, source, options, signal, report) => {
  const { width, height, parts, serialize, warnings } = inspectSvg(svg, source.root, options);
  const ctx = surface(width, height);
  const layers: MotionLayer[] = [];
  let byteCount = 0;
  try {
    for (const [i, part] of parts.entries()) {
      signal.throwIfAborted(); report(`渲染 ${i + 1} / ${parts.length}`);
      await paint(ctx, serialize(part.item), signal);
      // A scaled probe can lose hairlines, detached dots and faint shadows. Read alpha at
      // the actual output resolution so each AE anchor is at the real content center.
      const rgba = ctx.getImageData(0, 0, width, height).data;
      const bounds = visibleBounds(rgba, width, height);
      if (!bounds) continue;
      const length = bounds.width * bounds.height * 4;
      byteCount += length;
      if (byteCount > FIGMA_LIMIT.layerBytes) throw new Error('分层数据超过 160 MB，请改为 1× 或按组拆分。');
      const pixels = length === rgba.length ? rgba : new Uint8ClampedArray(length);
      if (pixels !== rgba) {
        const stride = bounds.width * 4;
        for (let y = 0; y < bounds.height; y++) {
          const start = ((y + bounds.top) * width + bounds.left) * 4;
          pixels.set(rgba.subarray(start, start + stride), y * stride);
        }
      }
      const name = String(layers.length + 1).padStart(3, '0') + '  ' + part.name;
      layers.push({ name, bounds, pixels, text: part.text, section: part.section, image: part.image });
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
