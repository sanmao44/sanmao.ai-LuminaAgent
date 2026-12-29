/** The ISO BMFF file type can declare AVIF as either the major or a compatible brand. */
export function isAvifImageBytes(bytes: Uint8Array) {
  if (bytes.length < 16) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = view.getUint32(0);
  if (view.getUint32(4) !== 0x66747970 || size < 16 || size > bytes.length || size % 4) return false; // ftyp
  for (let offset = 8; offset < Math.min(size, 4096); offset += 4) {
    if (offset === 12) continue; // minor version
    const brand = view.getUint32(offset);
    if (brand === 0x61766966 || brand === 0x61766973) return true; // avif / avis
  }
  return false;
}
