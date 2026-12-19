import { zipSync } from 'fflate';
import type { ImageLayerAsset } from '@/packages/contracts/creative';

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

function layerExtraData(name: string) {
  const payload = joinBytes([uint32(0), uint32(0), paddedPascalName(name), unicodeNameBlock(name)]);
  return joinBytes([uint32(payload.length), payload]);
}

function psdLayerRecord(layer: ExportableImageLayer, width: number, height: number) {
  const name = String(layer.name || '图层').slice(0, 120);
  const channels = [0, 1, 2, -1].map((id) => joinBytes([int16(id), uint32(width * height + 2)]));
  const flags = layer.visible ? 0 : 2;
  const header = joinBytes([
    uint32(0), uint32(0), uint32(height), uint32(width), uint16(4), ...channels,
    signature('8BIM'), signature('norm'), Uint8Array.of(Math.round(Math.min(100, Math.max(0, layer.opacity)) * 2.55), 0, flags, 0),
    layerExtraData(name),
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
  const records = [...layers].reverse().map((layer) => psdLayerRecord(layer, width, height));
  const layerInfoParts = [int16(records.length), ...records.map((record) => record.header), ...records.flatMap((record) => record.planes)];
  let layerInfo = joinBytes(layerInfoParts);
  if (layerInfo.length % 2) layerInfo = joinBytes([layerInfo, Uint8Array.of(0)]);
  const layerMaskInfo = joinBytes([uint32(layerInfo.length), layerInfo, uint32(0)]);
  const layerMaskSection = joinBytes([uint32(layerMaskInfo.length), layerMaskInfo]);
  const header = joinBytes([signature('8BPS'), uint16(1), new Uint8Array(6), uint16(3), uint32(height), uint32(width), uint16(8), uint16(3)]);
  const mergedImage = joinBytes([uint16(0), ...[0, 1, 2].map((channel) => layerChannelPixels(composite, channel))]);
  return joinBytes([header, uint32(0), uint32(0), layerMaskSection, mergedImage]);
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
