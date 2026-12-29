import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {
  PS2AE_LAYER_ACTIONS, PS2AE_LAYER_LIMIT, validPs2AeRevision,
  type Ps2AeInspection, type Ps2AeLayer, type Ps2AeMove, type Ps2AePreview,
} from '@/packages/contracts/ps2ae-motion';

function integer(value: string, min: number, max: number) {
  if (!/^-?\d+$/.test(value)) throw new Error('无效的预检数值');
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error('预检数值越界');
  return n;
}

function nameOf(value: string) {
  const name = decodeURIComponent(value).replace(/[\x00-\x1f]/g, ' ');
  if (name.length > 160) throw new Error('预检名称过长');
  return name;
}

export function parsePs2AeTree(text: string): Omit<Ps2AePreview, 'image' | 'movedImage'> {
  const [header, ...lines] = text.replace(/^\uFEFF/, '').replace(/[\r\n]+$/, '').split(/\r\n?|\n/);
  const [w, h, size, revision, name] = header.split('\t');
  const total = integer(size, 1, 100000);
  if (header.split('\t').length !== 5 || !validPs2AeRevision(revision) || !name || lines.length !== Math.min(total, PS2AE_LAYER_LIMIT)) {
    throw new Error('预检信息不完整');
  }
  const parents = new Map<number, Ps2AeLayer>();
  const layers = lines.map((line): Ps2AeLayer => {
    const fields = line.split('\t');
    const [id, parent, depth, kind, flags, action, x1, y1, x2, y2, clipBase, blendMode, opacity, fill] = fields;
    const op = PS2AE_LAYER_ACTIONS.find(key => key === action);
    if (!op || ![15, 17].includes(fields.length) || !/^[a-zA-Z0-9_]{1,64}$/.test(blendMode)) throw new Error('无法识别图层信息');
    const mask = integer(flags, 0, fields.length === 17 ? 8191 : 1023);
    const pixelMask = !!(mask & 32);
    if ((!pixelMask && fields.length === 17) || ((mask & 4096) && (mask & (1024 | 4 | 2))) ||
      (op === 'matte' && !(mask & 4096))) {
      throw new Error('无法识别像素蒙版');
    }
    const maskInfo = fields.length === 17 ? {
      canSplitMask: !!(mask & 4096), maskDisabled: !!(mask & 1024), maskUnlinked: !!(mask & 2048),
      maskDensity: integer(fields[14], 0, 255), maskFeather: integer(fields[15], 0, 100000000) / 100,
    } : {};
    const coord = (n: string) => integer(n, -100000000, 100000000);
    const layer = {
      id: integer(id, 1, 0x7fffffff), parent: integer(parent, 0, 0x7fffffff), depth: integer(depth, 0, 256),
      kind: integer(kind, 0, 255), name: nameOf(fields[fields.length - 1]), action: op,
      group: !!(mask & 1), hidden: !!(mask & 2), clip: !!(mask & 4), effects: !!(mask & 8), linked: !!(mask & 16),
      pixelMask, ...maskInfo, vectorMask: !!(mask & 64), style: !!(mask & 128), filter: !!(mask & 256),
      locked: !!(mask & 512), blendMode, opacity: integer(opacity, 0, 255), fill: integer(fill, 0, 255),
      clipBase: integer(clipBase, 0, 0x7fffffff),
      bounds: [coord(x1), coord(y1), coord(x2), coord(y2)],
    } satisfies Ps2AeLayer;
    const ancestor = parents.get(layer.parent);
    if (parents.has(layer.id) || (layer.parent ? !ancestor?.group || ancestor.depth + 1 !== layer.depth : layer.depth !== 0)) {
      throw new Error('图层关系不完整');
    }
    parents.set(layer.id, layer);
    return layer;
  });
  for (const layer of layers) {
    if (!layer.clipBase) continue;
    const base = parents.get(layer.clipBase);
    if (!base && layers.length < total) { layer.clipBase = 0; continue; }
    if (!base || base.parent !== layer.parent || base.clip || base.clipBase !== base.id || (!layer.clip && layer.id !== base.id)) {
      throw new Error('剪贴图层关系无效');
    }
  }
  return { width: integer(w, 1, 300000), height: integer(h, 1, 300000), total, name: nameOf(name), revision, layers };
}

async function boundedFile(file: string, max: number) {
  const info = await lstat(file);
  if (!info.isFile() || !info.size || info.size > max) throw new Error('临时预检数据无效');
  return readFile(file);
}

// Decode and re-encode to strip Photoshop metadata before the preview reaches the UI.
export async function previewImage(file: string, pixelLimit = 1500 ** 2) {
  const png = await boundedFile(file, 32 * 1024 ** 2);
  if (!png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('预览格式不正确');
  const image = await sharp(png, { limitInputPixels: pixelLimit }).resize(1500, 1500, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 94, alphaQuality: 100 }).toBuffer();
  return 'data:image/webp;base64,' + image.toString('base64');
}

export async function readPs2AeInspection(root: string, move?: Ps2AeMove): Promise<Ps2AeInspection> {
  const [report, image, movedImage] = await Promise.all([
    boundedFile(path.join(root, 'layers.tsv'), 6 * 1024 ** 2),
    previewImage(path.join(root, 'original.png')),
    move ? previewImage(path.join(root, 'moved.png')) : undefined,
  ]);
  const tree = parsePs2AeTree(report.toString('utf8'));
  const message = move?.hide ? '仅在临时副本隐藏。' : move ? '已在临时副本试移。' : '已读取原稿和图层。';
  return { status: 'inspected', message, preview: { ...tree, image, movedImage } };
}
