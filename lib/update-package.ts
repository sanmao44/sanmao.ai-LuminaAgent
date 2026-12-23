const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
const MAX_ZIP_COMMENT_BYTES = 0xffff;

export function missingUpdateArchiveFiles(input: Uint8Array, requiredFiles: readonly string[]) {
  const archive = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const searchStart = Math.max(0, archive.length - MAX_ZIP_COMMENT_BYTES - 22);
  let endOffset = -1;
  for (let offset = archive.length - 22; offset >= searchStart; offset -= 1) {
    if (archive.readUInt32LE(offset) !== EOCD_SIGNATURE) continue;
    const commentLength = archive.readUInt16LE(offset + 20);
    if (offset + 22 + commentLength === archive.length) { endOffset = offset; break; }
  }
  if (endOffset < 0) throw new Error('更新包 ZIP 目录无效或已损坏');
  const entryCount = archive.readUInt16LE(endOffset + 10);
  const directorySize = archive.readUInt32LE(endOffset + 12);
  const directoryOffset = archive.readUInt32LE(endOffset + 16);
  const directoryEnd = directoryOffset + directorySize;
  if (entryCount === 0xffff || directoryOffset === 0xffffffff || directorySize === 0xffffffff || directoryEnd > endOffset) {
    throw new Error('更新包 ZIP 目录格式不受支持');
  }
  const names = new Set<string>();
  let offset = directoryOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > directoryEnd || archive.readUInt32LE(offset) !== CENTRAL_DIRECTORY_SIGNATURE) {
      throw new Error('更新包 ZIP 目录条目无效');
    }
    const nameLength = archive.readUInt16LE(offset + 28);
    const extraLength = archive.readUInt16LE(offset + 30);
    const commentLength = archive.readUInt16LE(offset + 32);
    const nextOffset = offset + 46 + nameLength + extraLength + commentLength;
    if (nextOffset > directoryEnd) throw new Error('更新包 ZIP 文件名超出目录边界');
    names.add(archive.toString('utf8', offset + 46, offset + 46 + nameLength).replace(/\/$/, ''));
    offset = nextOffset;
  }
  if (offset !== directoryEnd) throw new Error('更新包 ZIP 目录长度不匹配');
  return requiredFiles.filter((file) => !names.has(file));
}
