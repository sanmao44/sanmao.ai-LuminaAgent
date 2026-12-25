import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Ps2AeAsset } from '@/packages/contracts/ps2ae';

// Only bundled resources; never load paths supplied by the model, client or a skill.
const readPart = (name: string) => readFile(path.join(process.cwd(), 'lib', 'ps2ae', 'scripts', name), 'utf8');

export async function photoshopProgram(localFolders?: string[], desktop = false): Promise<string> {
  const parts = await Promise.all(['plan.jsxinc', 'photoshop.jsxinc', 'entry.jsxinc'].map(readPart));
  // Only server-generated scratch directories enter the fixed program, never client filenames.
  return '(function (localFolders, desktop) {\n' + parts.join('\n') + '\n}(' + JSON.stringify(localFolders ?? null) + ', ' + desktop + '));';
}

export async function readPs2AeScript(asset: Ps2AeAsset): Promise<string> {
  if (asset === 'navigator') return readPart('navigator.jsx');
  if (asset === 'photoshop') return '\uFEFF#target photoshop\n' + await photoshopProgram();
  throw new Error('未知的 PS2AE 脚本');
}
