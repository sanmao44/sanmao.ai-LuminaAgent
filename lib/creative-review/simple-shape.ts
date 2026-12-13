import type { CreativeReviewEvidence } from '@/packages/contracts/creative-review';

const colors = ['红', '绿', '蓝'];

/** A narrow veto, never a pass. Only an isolated, solid primary-color disk or
 * square against white can contradict a matching single-shape request here. */
export function simpleShapeMismatch(brief: string, decoded: unknown): CreativeReviewEvidence | undefined {
  const request = /^(?:请)?(?:画|绘制|展示|显示|制作|生成)?(?:一个|一颗|一枚)?([红绿蓝])色的?(圆形|圆|正方形|方块)[。！]?$/u.exec(brief.trim());
  if (!request || !decoded || typeof decoded !== 'object') return;
  const { data, width, height, channels } = decoded as { data?: Uint8Array | Uint8ClampedArray; width?: number; height?: number; channels?: number };
  if (!data || !width || !height || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)
    || width < 40 || height < 40 || (channels !== 3 && channels !== 4) || data.length !== width * height * channels) return;

  const counts = [0, 0, 0];
  let left = width, right = -1, top = height, bottom = -1, white = 0;
  for (let i = 0; i < data.length; i += channels) {
    if (channels === 4 && data[i + 3] < 250) return;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (Math.min(r, g, b) >= 230) { white++; continue; }
    const index = r > 145 && Math.max(g, b) < 95 ? 0 : g > 105 && Math.max(r, b) < 75 ? 1 : b > 145 && Math.max(r, g) < 95 ? 2 : -1;
    if (index < 0) continue;
    counts[index]++;
    const x = (i / channels) % width, y = Math.floor(i / channels / width);
    left = Math.min(x, left); right = Math.max(x, right);
    top = Math.min(y, top); bottom = Math.max(y, bottom);
  }
  const area = width * height, pixels = Math.max(...counts);
  const w = right - left + 1, h = bottom - top + 1;
  if (pixels < area * 0.03 || white < area * 0.2 || pixels + white < area * 0.97 || counts.reduce((a, b) => a + b) !== pixels
    || Math.min(w, h) < 32 || Math.abs(w / h - 1) > 0.04 || left < 2 || top < 2 || right >= width - 2 || bottom >= height - 2) return;
  // Bound symmetric difference against the actual shape, not just a similar area.
  const color = counts.indexOf(pixels);
  const fill = pixels / (w * h);
  const disk = Math.abs(fill - Math.PI / 4) < 0.035;
  if (!disk && fill < 0.97) return;
  let conflicts = 0;
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const inside = !disk || ((2 * (x - left) + 1) / w - 1) ** 2 + ((2 * (y - top) + 1) / h - 1) ** 2 <= 1;
      const i = (y * width + x) * channels;
      const matches = data[i + color] - Math.max(data[i + (color + 1) % 3], data[i + (color + 2) % 3]) > 64;
      if (matches !== inside) conflicts++;
    }
  }
  if (conflicts > pixels * 0.035) return;
  const requestedDisk = request[2].startsWith('圆');
  if (colors[color] === request[1] && disk === requestedDisk) return;
  const observed = `${colors[color]}色${disk ? '圆形' : '正方形'}`;
  const expected = `${request[1]}色${request[2]}`;
  return {
    dimension: 'brief_visual_compliance', source: 'rule', status: 'fail',
    criterion: '白底单个实心图形的主色与轮廓应符合明确要求', expected,
    observed: `${observed}，主体范围 ${w}×${h} px，填充率 ${(fill * 100).toFixed(1)}%`,
    reason: `解码后的像素显示${observed}，与要求的${expected}不符。`,
  };
}
