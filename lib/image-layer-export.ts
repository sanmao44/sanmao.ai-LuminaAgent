import { zipSync } from 'fflate';
import type { ImageLayerAsset } from '@/packages/contracts/creative';
import { FIGMA_LIMIT, type MotionFolder, type MotionLayer, type PixelBounds } from '@/packages/contracts/figma-psd';

export type ExportableImageLayer = ImageLayerAsset & { visible: boolean; opacity: number; pixels: Uint8ClampedArray };
export type LayeredPsdInput = { width: number; height: number; layers: ExportableImageLayer[]; composite: Uint8ClampedArray };

function joinBytes(parts: readonly Uint8Array[]) {
  const output = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) { output.set(part, offset); offset += part.byteLength; }
  return output;
}
function uint16(value: number) { const bytes = new Uint8Array(2); new DataView(bytes.buffer).setUint16(0, value, false); return bytes; }
function int16(value: number) { const bytes = new Uint8Array(2); new DataView(bytes.buffer).setInt16(0, value, false); return bytes; }
function uint32(value: number) { const bytes = new Uint8Array(4); new DataView(bytes.buffer).setUint32(0, value, false); return bytes; }
function signature(value: string) { return new TextEncoder().encode(value); }

function paddedPascalName(value: string) {
  const bytes = new TextEncoder().encode(value).slice(0, 255);
  const raw = joinBytes([Uint8Array.of(bytes.length), bytes]);
  const padded = new Uint8Array(Math.ceil(raw.length / 4) * 4);
  padded.set(raw);
  return padded;
}

function unicodeNameBlock(name: string) {
  const encoded = new Uint8Array(name.length * 2);
  const view = new DataView(encoded.buffer);
  for (let index = 0; index < name.length; index += 1) view.setUint16(index * 2, name.charCodeAt(index), false);
  const payload = joinBytes([uint32(name.length), encoded]);
  const padded = payload.length % 2 ? joinBytes([payload, Uint8Array.of(0)]) : payload;
  return joinBytes([signature('8BIM'), signature('luni'), uint32(payload.length), padded]);
}

function layerChannelPixels(pixels: Uint8ClampedArray, channel: number) {
  const output = new Uint8Array(pixels.length / 4);
  for (let source = channel, target = 0; source < pixels.length; source += 4, target += 1) output[target] = pixels[source];
  return output;
}

function layerExtraData(name: string, divider?: 2 | 3) {
  const parts = [uint32(0), uint32(0), paddedPascalName(name), unicodeNameBlock(name)];
  if (divider) {
    const content = divider === 2 ? joinBytes([uint32(2), signature('8BIMpass')]) : uint32(3);
    parts.push(signature('8BIMlsct'), uint32(content.length), content);
  }
  const payload = joinBytes(parts);
  return joinBytes([uint32(payload.length), payload]);
}

function psdLayerRecord(layer: Pick<ExportableImageLayer, 'visible' | 'pixels' | 'name' | 'opacity'>, box: PixelBounds, divider?: 2 | 3) {
  const { width, height, left, top } = box;
  const name = String(layer.name || '图层').slice(0, 120);
  const channels = [0, 1, 2, -1].map((id) => joinBytes([int16(id), uint32(width * height + 2)]));
  const flags = divider ? 24 : layer.visible ? 0 : 2;
  const header = joinBytes([
    uint32(top), uint32(left), uint32(top + height), uint32(left + width), uint16(4), ...channels,
    signature('8BIM'), signature('norm'), Uint8Array.of(Math.round(Math.min(100, Math.max(0, layer.opacity)) * 2.55), 0, flags, 0),
    layerExtraData(name, divider),
  ]);
  const planes = [0, 1, 2, 3].map((channel) => joinBytes([uint16(0), layerChannelPixels(layer.pixels, channel)]));
  return { header, planes };
}

/** Build a layered, 8-bit RGB PSD while keeping each source image as an editable layer. */
export function buildLayeredPsdBytes(input: LayeredPsdInput) {
  const { width, height, layers, composite } = input;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 30000 || height > 30000) throw new Error('PSD 导出尺寸无效。');
  const expectedBytes = width * height * 4;
  if (composite.length !== expectedBytes || layers.some((layer) => layer.pixels.length !== expectedBytes)) throw new Error('PSD 图层像素数据不完整。');
  const records = [...layers].reverse().map(layer => psdLayerRecord(layer, { left: 0, top: 0, width, height }));
  return encodePsd(width, height, records, composite, false);
}

// PSD layer records run from back to front. Type 3 precedes the children, type 2 closes the folder.
function folderRecord(name: string, divider: 2 | 3) {
  return psdLayerRecord({ name, pixels: new Uint8ClampedArray(0), visible: true, opacity: 100 },
    { width: 0, height: 0, top: 0, left: 0 }, divider);
}

/** Motion layers and rasterized composite follow SVG painter order: background first. */
export function buildCroppedPsdBytes(width: number, height: number, layers: readonly MotionLayer[], composite: Uint8ClampedArray, folders: readonly MotionFolder[] = []) {
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 30000) || !layers.length || layers.length > 8000 ||
      composite.length !== width * height * 4) throw new Error('PSD 画板尺寸或图层数量无效。');
  const records = layers.map(layer => {
    const b = layer.bounds;
    if (![b.width, b.height, b.left, b.top].every(Number.isInteger) || b.width < 1 || b.height < 1 || b.top < 0 || b.left < 0 ||
        b.left + b.width > width || b.top + b.height > height || layer.pixels.length !== b.width * b.height * 4) {
      throw new Error('PSD 图层边界或像素长度不正确。');
    }
    return psdLayerRecord({ ...layer, visible: true, opacity: 100 }, b);
  });
  let end = 0;
  if (folders.length > FIGMA_LIMIT.folders) throw new Error('分组数量过多。');
  for (const { first, count, name } of folders) {
    if (!Number.isInteger(first) || !Number.isInteger(count) || !name.trim() || count < 2 || first < end || first + count > layers.length) {
      throw new Error('PSD 分组越界或相互重叠。');
    }
    end = first + count;
  }
  for (const { first, count, name } of [...folders].reverse()) {
    records.splice(first + count, 0, folderRecord(name, 2));
    records.splice(first, 0, folderRecord('</Layer group>', 3));
  }
  let alpha = false;
  for (let i = 3; i < composite.length; i += 4) if (composite[i] !== 255) { alpha = true; break; }
  return encodePsd(width, height, records, composite, alpha);
}

function encodePsd(width: number, height: number, records: ReturnType<typeof psdLayerRecord>[], composite: Uint8ClampedArray, alpha: boolean) {
  const parts = [int16(alpha ? -records.length : records.length), ...records.map(r => r.header), ...records.flatMap(r => r.planes)];
  const bytes = parts.reduce((n, p) => n + p.byteLength, 0);
  if (bytes & 1) parts.push(Uint8Array.of(0));
  const size = bytes + (bytes & 1);
  const header = [signature('8BPS'), uint16(1), new Uint8Array(6), uint16(alpha ? 4 : 3), uint32(height), uint32(width), uint16(8), uint16(3)];
  const merged = [0, 1, 2].map(channel => layerChannelPixels(composite, channel));
  if (alpha) {
    // Photoshop's merged transparency channel stores the colour composite against white.
    const matte = layerChannelPixels(composite, 3);
    for (const channel of merged) for (let i = 0; i < matte.length; i++) channel[i] = 255 - Math.round((255 - channel[i]) * matte[i] / 255);
    merged.push(matte);
  }
  return joinBytes([...header, uint32(0), uint32(0), uint32(size + 8), uint32(size), ...parts, uint32(0), uint16(0), ...merged]);
}

export async function buildImageLayerZip(layers: readonly ImageLayerAsset[]) {
  if (!layers.length) throw new Error('没有可导出的图层。');
  const entries: Record<string, Uint8Array> = {};
  let totalBytes = 0;
  for (const [index, layer] of layers.entries()) {
    const response = await fetch(layer.url, { cache: 'no-store' });
    if (!response.ok) throw new Error(`下载图层“${layer.name || index + 1}”失败：HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    totalBytes += bytes.byteLength;
    if (totalBytes > 250 * 1024 * 1024) throw new Error('图层总大小超过 250MB，无法在浏览器中打包。');
    const mime = layer.mimeType.toLowerCase();
    const extension = mime.includes('svg') ? 'svg' : mime.includes('jpeg') ? 'jpg' : mime.includes('webp') ? 'webp' : mime.includes('gif') ? 'gif' : 'png';
    const safeName = String(layer.name || `图层 ${index + 1}`).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || `图层 ${index + 1}`;
    entries[`${String(index + 1).padStart(2, '0')}-${safeName}.${extension}`] = bytes;
  }
  return zipSync(entries, { level: 6 });
}
