import sharp from 'sharp';
import type { readPhotoshopLayerRecords } from '@/lib/photoshop-layer-records';

type PsdLayout = Pick<Awaited<ReturnType<typeof readPhotoshopLayerRecords>>,
  'psb' | 'width' | 'height' | 'channels' | 'depth' | 'mode' | 'compositeAt'>;

// One Photoshop PackBits row. A run cannot cross a scanline or channel.
function unpack(input: Uint8Array, row: Uint8Array) {
  let i = 0, x = 0;
  while (i < input.length) {
    const op = input[i++];
    if (op === 128) continue;
    const count = op < 128 ? op + 1 : 257 - op;
    if (x + count > row.length) return false;
    if (op < 128) {
      if (i + count > input.length) return false;
      row.set(input.subarray(i, i + count), x);
      i += count;
    } else {
      if (i >= input.length) return false;
      row.fill(input[i++], x, x + count);
    }
    x += count;
  }
  return x === row.length;
}

// Only the merged RGB compatibility image in a verified PSD. Never use a
// channel from a hidden layer or the document's extra spot/alpha channels.
// This is a static navigation aid, not an AE frame or a color proof.
export async function psdReference(file: Blob, layout: PsdLayout) {
  const { psb, width, height, channels, mode, depth, compositeAt } = layout;
  if (psb || mode !== 'RGB' || (depth !== 8 && depth !== 16) || channels < 3 ||
    width * height > 64_000_000 || compositeAt + 2 > file.size) return;
  async function read(start: number, count: number) {
    return Buffer.from(await file.slice(start, start + count).arrayBuffer());
  }
  const compression = (await read(compositeAt, 2)).readUInt16BE();
  if (compression !== 0 && compression !== 1) return;
  let cursor = compositeAt + 2;
  const stride = depth / 8, rowBytes = width * stride;
  const lengths = compression ? await read(cursor, 6 * height) : undefined;
  if (lengths) {
    if (lengths.length !== 6 * height) return;
    cursor += 2 * height * channels;
  }
  // Read at most one bounded plane at a time, subsampling before allocating
  // the interleaved buffer so print-size documents do not exhaust the host.
  const step = Math.max(1, Math.ceil(Math.max(width, height) / 3000));
  const w = Math.ceil(width / step), h = Math.ceil(height / step);
  const pixels = Buffer.alloc(w * h * 3);
  const row = new Uint8Array(rowBytes);
  for (let c = 0; c < 3; c++) {
    const sizeAt = (y: number) => lengths ? lengths.readUInt16BE((c * height + y) * 2) : rowBytes;
    let size = 0;
    for (let y = 0; y < height; y++) {
      const n = sizeAt(y);
      if (!n || n > rowBytes * 2 + 128) return;
      size += n;
    }
    if (size > 48 * 1024 ** 2 || cursor + size > file.size) return;
    const plane = await read(cursor, size);
    cursor += size;
    let at = 0, out = c;
    for (let y = 0; y < height; y++) {
      const n = sizeAt(y);
      if (y % step === 0) {
        const source = plane.subarray(at, at + n);
        if (lengths && !unpack(source, row)) return;
        const bytes = lengths ? row : source;
        for (let x = 0; x < rowBytes; x += step * stride) {
          pixels[out] = bytes[x];
          out += 3;
        }
      }
      at += n;
    }
  }
  return sharp(pixels, { raw: { width: w, height: h, channels: 3 } })
    .resize(1500, 1500, { fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 3 }).toBuffer();
}
