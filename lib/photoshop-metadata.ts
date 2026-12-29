import { photoshopVersion } from "../packages/contracts/photoshop";

// Read only structural fields. Skip large sections by offset,
// including in PSB files whose section lengths exceed 32 bits.
const WINDOW = 32 * 1024;
const MAX_WINDOWS = 128;
const MODES = ["位图", "灰度", "索引颜色", "RGB", "CMYK", "", "", "多通道", "双色调", "Lab"];

export class ReadLimit extends Error {}

export function checkEnd(end: number, limit: number) {
  if (!Number.isSafeInteger(end) || end > limit) throw new Error("PSD / PSB 文件不完整或图层数据长度无效");
  return end;
}

export class PhotoshopMetadataReader {
  offset = 0;
  private start = 0;
  private buffer = new ArrayBuffer(0);
  private windows = 0;
  constructor(
    private readonly file: Blob,
    private readonly maxWindows = MAX_WINDOWS,
    private readonly signal?: AbortSignal,
  ) {}

  async header(fileName: string) {
    const header = await this.read(26, this.file.size);
    const version = photoshopVersion(new Uint8Array(header.buffer, header.byteOffset, 6));
    const psb = version === 2, channels = header.getUint16(12), depth = header.getUint16(22);
    const height = header.getUint32(14), width = header.getUint32(18), mode = MODES[header.getUint16(24)];
    if (!version || !mode || !channels || channels > 56 || ![1, 8, 16, 32].includes(depth)
      || !width || !height || Math.max(width, height) > (psb ? 300000 : 30000)) {
      throw new Error(`${fileName} 不是有效的 PSD / PSB 设计稿`);
    }
    return { psb, width, height, mode, depth, channels };
  }

  async read(size: number, limit: number) {
    const offset = this.offset;
    const end = checkEnd(offset + size, limit);
    if (end > this.start + this.buffer.byteLength) {
      this.signal?.throwIfAborted();
      if (++this.windows > this.maxWindows) throw new ReadLimit();
      this.buffer = await this.file.slice(offset, offset + WINDOW).arrayBuffer();
      this.start = offset;
      checkEnd(size, this.buffer.byteLength);
    }
    this.offset = end;
    return new DataView(this.buffer, offset - this.start, size);
  }

  async sectionEnd(limit: number, long = false) {
    const view = await this.read(long ? 8 : 4, limit);
    const size = long ? view.getUint32(0) * 2 ** 32 + view.getUint32(4) : view.getUint32(0);
    return checkEnd(this.offset + size, limit);
  }
}
