import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PS2AE_FPS, PS2AE_IMPORT, type Ps2AeAsset, type Ps2AeImportSettings } from '@/packages/contracts/ps2ae';
import { PS2AE_DEFAULT, PS2AE_LAYER_LIMIT, PS2AE_PRESETS, type Ps2AePlan } from '@/packages/contracts/ps2ae-motion';

// Only bundled resources; never load paths supplied by the model, client or a skill.
const readPart = (name: string) => readFile(path.join(process.cwd(), 'lib', 'ps2ae', 'scripts', name), 'utf8');

export async function photoshopProgram(localFolders?: string[], desktop = false, plan?: Ps2AePlan, proofRoot?: string): Promise<string> {
  const parts = await Promise.all([
    'matte-layout.jsxinc', 'plan.jsxinc', 'ps-matte.jsxinc', 'photoshop.jsxinc', 'proof.jsxinc', 'entry.jsxinc',
  ].map(readPart));
  // Only server-generated scratch directories and validated enums/numbers enter the fixed program.
  const args = [localFolders ?? null, desktop, plan ?? { settings: PS2AE_DEFAULT },
    PS2AE_PRESETS, proofRoot ?? null, PS2AE_LAYER_LIMIT];
  return '(function (localFolders, desktop, request, presets, proofRoot, layerLimit) {\n' + parts.join('\n') +
    '\n}(' + args.map(value => JSON.stringify(value)).join(',') + '));';
}

// ExtendScript parses File paths as URIs. Preserve literal percent sequences,
// quotes and Unicode line separators in Windows filenames.
const fileUri = (file: string) => encodeURI(file.replace(/\\/g, '/')).replace(/#/g, '%23');

async function navigatorProgram() {
  const [navigator, ...modules] = await Promise.all([
    'navigator.jsx', 'ae-bounds.jsxinc', 'matte-layout.jsxinc', 'ae-matte.jsxinc', 'ae-motion.jsxinc',
  ].map(readPart));
  return navigator.replace('// @ps2ae-bundled', () => modules.join('\n'));
}

export async function afterEffectsProgram(job?: { file: string; root: string; settings: Ps2AeImportSettings; textNames?: string[] }) {
  const [importer, navigator] = await Promise.all([readPart('importer.jsxinc'), navigatorProgram()]);
  const args = [job ? fileUri(job.file) : null, job ? fileUri(job.root) : null, job?.settings ?? PS2AE_IMPORT, PS2AE_FPS];
  const textNames = (job?.textNames ?? []).map(name => encodeURIComponent(name));
  return '\uFEFF#target aftereffects\n(function(inputPath, rootPath, settings, rates, textNames) {\n' +
    'function withNavigation(ps2aeImportReady) {\n' + navigator.replace(/^\s*#target aftereffects\s*/, '') + '\n}\n' +
    importer + '\n}(' + [...args, textNames].map(value => JSON.stringify(value)).join(',') + '));';
}

export async function readPs2AeScript(asset: Ps2AeAsset): Promise<string> {
  if (asset === 'navigator') return navigatorProgram();
  if (asset === 'importer') return afterEffectsProgram();
  if (asset === 'photoshop') return '\uFEFF#target photoshop\n' + await photoshopProgram();
  throw new Error('未知的 PS2AE 脚本');
}
