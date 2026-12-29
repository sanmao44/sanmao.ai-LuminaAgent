import { PhotoshopMetadataReader } from '../photoshop-metadata';

// Photoshop resource 1036 contains a small RGB JPEG. Never decode a composite,
// scan image planes, or use Photoshop 4's BGR thumbnail as a colour reference.
const MAX_JPEG_BYTES = 64 * 1024;
const MAX_SIDE = 512;

// Verify the actual JPEG frame size before handing the image to the browser.
// An embedded file can disagree with the outer 28-byte thumbnail header.
function matchesFrame(bytes: DataView, width: number, height: number) {
  if (bytes.byteLength < 12 || bytes.getUint16(0) !== 0xffd8) return false;
  for (let offset = 2; offset + 4 <= bytes.byteLength;) {
    const marker = bytes.getUint16(offset);
    const size = bytes.getUint16(offset + 2);
    if (marker < 0xff00 || size < 2 || offset + 2 + size > bytes.byteLength) return false;
    if (marker === 0xffc0 || marker === 0xffc2) {
      return size >= 8 && bytes.getUint16(offset + 5) === height && bytes.getUint16(offset + 7) === width;
    }
    if (marker === 0xffda || marker === 0xffd9) return false;
    offset += 2 + size;
  }
  return false;
}

async function embeddedThumbnail(file: Blob, reader: PhotoshopMetadataReader, signal?: AbortSignal) {
  reader.offset = await reader.sectionEnd(file.size); // color mode data
  const end = await reader.sectionEnd(file.size);
  for (let i = 0; i < 256 && reader.offset + 12 <= end; i++) {
    const block = await reader.read(7, end);
    if (block.getUint32(0) !== 0x3842494d) break; // 8BIM
    const name = block.getUint8(6);
    reader.offset += name + (1 + name) % 2;
    const next = await reader.sectionEnd(end);
    const size = next - reader.offset;
    if (block.getUint16(4) === 1036 && size > 28 && size <= MAX_JPEG_BYTES + 28) {
      const info = await reader.read(28, next);
      const width = info.getUint32(4), height = info.getUint32(8);
      if (info.getUint32(0) !== 1 || info.getUint32(20) !== size - 28 || info.getUint16(24) !== 24 ||
        info.getUint16(26) !== 1 || !width || !height || Math.max(width, height) > MAX_SIDE) break;
      signal?.throwIfAborted();
      const jpeg = file.slice(reader.offset, next, 'image/jpeg');
      if (matchesFrame(new DataView(await jpeg.arrayBuffer()), width, height)) return jpeg;
      break;
    }
    reader.offset = next + size % 2;
  }
}

/** Optional file-picker hint. A missing thumbnail must never prevent saving. */
export async function readDesignPreview(file: Blob, signal?: AbortSignal) {
  const reader = new PhotoshopMetadataReader(file, 8, signal);
  const header = await reader.header('PSD / PSB').catch(() => undefined);
  if (!header || signal?.aborted) return;
  const thumbnail = await embeddedThumbnail(file, reader, signal).catch(() => undefined);
  if (!signal?.aborted) return { width: header.width, height: header.height, thumbnail };
}
