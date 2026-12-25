/** Shared by ordinary document attachments and explicit Photoshop tools. */
export const PHOTOSHOP_ACCEPT = '.psd,.psb';

// Explorer may supply no MIME type, an image MIME type, or octet-stream.
export function isPhotoshopFile(file: { name: string; type: string }): boolean {
  return /\.ps[db]$/i.test(file.name) || /^(?:image\/(?:vnd\.adobe\.photoshop|x-photoshop|psd)|application\/photoshop)$/i.test(file.type);
}

export function photoshopVersion(bytes: Uint8Array): 1 | 2 | undefined {
  if (bytes.length >= 6 && bytes[0] === 0x38 && bytes[1] === 0x42 && bytes[2] === 0x50 && bytes[3] === 0x53
    && bytes[4] === 0 && (bytes[5] === 1 || bytes[5] === 2)) return bytes[5];
}
