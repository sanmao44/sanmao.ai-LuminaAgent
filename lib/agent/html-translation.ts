import type { CreativeReviewStatus } from '@/packages/contracts/creative-review';

type Translation = { status: 'pass'; appearance: string } | { status: Exclude<CreativeReviewStatus, 'pass'> };

// Decompose only a simple, affirmative, single-subject instruction. Let the full
// multi-frame reviewer handle compound actions, timing, negations and captions.
function requestedTranslation(brief: string) {
  const match = /^(?:请)?(?:画|绘制|显示|展示|制作|生成)?(?:一个|一只|一颗|一辆|一条|一枚)?(?:向([左右上下])(?:移动|平移)的([\p{Script=Han}]{1,16})|([\p{Script=Han}]{1,16})向([左右上下])(?:移动|平移))[。！]?$/u.exec(brief.trim());
  if (!match) return;
  const subject = match[2] || match[3];
  if (/[不勿别没无非禁止先再后慢快逐渐速循环并且只需和与或从向变动转闪跳字]/u.test(subject)) return;
  const direction = match[1] || match[4];
  return { horizontal: direction === '左' || direction === '右', sign: direction === '左' || direction === '上' ? -1 : 1,
    appearance: brief.replace(/向[左右上下](?:移动|平移)的?/u, '') };
}

function colorDistance(a: Uint8Array, i: number, b: Uint8Array, j: number) {
  return Math.max(Math.abs(a[i] - b[j]), Math.abs(a[i + 1] - b[j + 1]), Math.abs(a[i + 2] - b[j + 2]));
}

/** A single connected foreground, fully in view, against the same plain background. */
function foreground(rgb: Uint8Array, background: Uint8Array, width: number, height: number) {
  if (rgb.length !== 3 * width * height) return;
  const mask = new Uint8Array(width * height);
  let count = 0, sumX = 0, sumY = 0, first = 0;
  for (let i = 0; i < mask.length; i++) {
    if (colorDistance(rgb, i * 3, background, 0) <= 20) continue;
    const x = i % width, y = Math.floor(i / width);
    if (!x || !y || x === width - 1 || y === height - 1) return;
    mask[i] = 1;
    if (!count) first = i;
    count++;
    sumX += x;
    sumY += y;
  }
  if (count < 64 || count > mask.length * 0.7) return;
  const pixels = new Int32Array(count);
  pixels[0] = first;
  mask[first] = 0;
  let size = 1;
  for (let i = 0; i < size; i++) {
    const p = pixels[i];
    for (const next of [p - 1, p + 1, p - width, p + width]) {
      if (!mask[next]) continue;
      mask[next] = 0;
      pixels[size++] = next;
    }
  }
  if (size !== count) return;
  return { rgb, pixels, x: sumX / count, y: sumY / count };
}

/** Compare the translated pixels too. A moving centroid alone can be a resize or a color change. */
export function checkTranslation(brief: string, frames: readonly Uint8Array[], width: number, height: number): Translation | undefined {
  const request = requestedTranslation(brief);
  if (!request) return;
  const unknown = { status: 'unknown' } as const;
  if (frames.length !== 3) return unknown;
  const objects = frames.map((frame) => foreground(frame, frames[0], width, height));
  let forward = 0;
  for (let i = 1; i < objects.length; i++) {
    const a = objects[i - 1], b = objects[i];
    if (!a || !b || Math.abs(a.pixels.length / b.pixels.length - 1) > 0.04) return unknown;
    const dx = b.x - a.x, dy = b.y - a.y;
    const distance = request.sign * (request.horizontal ? dx : dy);
    if (Math.abs(distance) < 2 || Math.abs(request.horizontal ? dy : dx) > 1) return unknown;
    let changed = 0;
    for (const p of a.pixels) {
      const x = p % width + Math.round(dx), y = Math.floor(p / width) + Math.round(dy);
      if (x < 0 || y < 0 || x >= width || y >= height) return unknown;
      if (colorDistance(a.rgb, p * 3, b.rgb, (y * width + x) * 3) > 32) changed++;
    }
    if (changed > a.pixels.length * 0.05) return unknown;
    if (distance > 0) forward++;
  }
  if (forward === 0) return { status: 'fail' };
  return forward === 2 ? { status: 'pass', appearance: request.appearance } : unknown;
}
