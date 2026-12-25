import { spawn } from 'node:child_process';
import { access, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { calculateSourceFingerprint } from './source-fingerprint.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function runNextBuild(root, args) {
  return new Promise((resolve) => {
    const nextCli = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
    const child = spawn(process.execPath, [nextCli, 'build', '--webpack', ...args], {
      cwd: root,
      stdio: 'inherit',
    });
    child.once('error', () => resolve(1));
    child.once('exit', (code) => resolve(code ?? 1));
  });
}

export async function buildProductionApp({
  root = ROOT,
  args = [],
  distDirectory = process.env.SANMAO_QA_DIST_DIR || '.next',
  sourceFingerprint: providedFingerprint = '',
  fingerprint = calculateSourceFingerprint,
  runBuild = runNextBuild,
} = {}) {
  const sourceFingerprint = /^[a-f0-9]{64}$/.test(providedFingerprint)
    ? providedFingerprint
    : await fingerprint(root);
  if (!/^[a-f0-9]{64}$/.test(sourceFingerprint)) throw new Error('Invalid source fingerprint.');

  const exitCode = await runBuild(root, args);
  if (exitCode !== 0) return exitCode;

  const buildDirectory = path.resolve(root, distDirectory);
  await access(path.join(buildDirectory, 'BUILD_ID'));
  const markerPath = path.join(buildDirectory, '.sanmao-source-fingerprint');
  const temporaryPath = `${markerPath}.${process.pid}.tmp`;
  await writeFile(temporaryPath, sourceFingerprint, 'ascii');
  await rename(temporaryPath, markerPath);
  return 0;
}

async function main() {
  try {
    process.exitCode = await buildProductionApp({
      args: process.argv.slice(2),
      sourceFingerprint: process.env.SANMAO_BUILD_SOURCE_FINGERPRINT,
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
