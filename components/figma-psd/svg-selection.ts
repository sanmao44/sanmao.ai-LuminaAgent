import { FIGMA_LIMIT } from '@/packages/contracts/figma-psd';

export type SvgFileSelection = Pick<File, 'name' | 'size' | 'lastModified'>;

export type SvgSelectionUpdate<T extends SvgFileSelection> = {
  files: T[];
  added: number;
  duplicates: number;
  invalid: number;
  oversized: number;
  overLimit: number;
};

function identity(file: SvgFileSelection) {
  return `${file.name.toLocaleLowerCase()}\u0000${file.size}\u0000${file.lastModified}`;
}

export function appendSvgFiles<T extends SvgFileSelection>(
  current: readonly T[],
  incoming: readonly T[],
): SvgSelectionUpdate<T> {
  const files = [...current];
  const known = new Set(files.map(identity));
  let duplicates = 0;
  let invalid = 0;
  let oversized = 0;
  let overLimit = 0;

  for (const file of incoming) {
    if (!/\.svg$/i.test(file.name)) { invalid++; continue; }
    if (file.size > FIGMA_LIMIT.svg) { oversized++; continue; }
    const key = identity(file);
    if (known.has(key)) { duplicates++; continue; }
    if (files.length >= FIGMA_LIMIT.boards) { overLimit++; continue; }
    files.push(file);
    known.add(key);
  }

  return { files, added: files.length - current.length, duplicates, invalid, oversized, overLimit };
}

export function removeSvgFile<T>(files: readonly T[], index: number): T[] {
  if (!Number.isInteger(index) || index < 0 || index >= files.length) return [...files];
  return files.filter((_, fileIndex) => fileIndex !== index);
}