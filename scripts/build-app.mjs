import { spawn } from 'node:child_process';
import { access, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { calculateSourceFingerprint } from './source-fingerprint.mjs';
import { acquireNextBuildLock } from './build-lock.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function runNextBuild(root, args) {
  return new Promise((resolve) => {
    const nextCli = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
    const child = spawn(process.execPath, [nextCli, 'build', '--turbopack', ...args], {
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
  const releaseBuildLock = await acquireNextBuildLock(root, {
    onWait: (elapsedMs) => {
      const elapsedSeconds = Math.floor(elapsedMs / 1_000);
      process.stdout.write(`已有网页构建正在运行，已排队 ${elapsedSeconds} 秒。\n`);
    },
  });
  const isolatedBuild = distDirectory !== '.next';
  const tsconfigPath = path.join(root, 'tsconfig.json');
  const nextEnvPath = path.join(root, 'next-env.d.ts');
  let originalTsconfig = null;
  let originalNextEnv = null;

  try {
    if (isolatedBuild) {
      try { originalTsconfig = await readFile(tsconfigPath, 'utf8'); } catch {}
      try { originalNextEnv = await readFile(nextEnvPath, 'utf8'); } catch {}
    }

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
  } finally {
    if (isolatedBuild) {
      try {
        if (originalTsconfig !== null) {
          const currentTsconfig = await readFile(tsconfigPath, 'utf8');
          const configuredBuildDir = distDirectory.replaceAll('\\', '/');
          const generatedIncludes = new Set([
            `${configuredBuildDir}/types/**/*.ts`,
            `${configuredBuildDir}/dev/types/**/*.ts`,
          ]);
          const currentConfig = JSON.parse(currentTsconfig);
          const originalConfig = JSON.parse(originalTsconfig);
          if (Array.isArray(currentConfig.include)) {
            currentConfig.include = currentConfig.include.filter((entry) => !generatedIncludes.has(entry));
            if (JSON.stringify(currentConfig) === JSON.stringify(originalConfig)) {
              await writeFile(tsconfigPath, originalTsconfig, 'utf8');
            }
          }
        }
      } catch {}

      try {
        if (originalNextEnv !== null) {
          const currentNextEnv = await readFile(nextEnvPath, 'utf8');
          const configuredBuildDir = distDirectory.replaceAll('\\', '/');
          const generatedImport = `import "./${configuredBuildDir}/types/routes.d.ts";`;
          const originalImport = originalNextEnv.match(/^import "\.\/[^"\r\n]*\/types\/routes\.d\.ts";$/mu)?.[0];
          if (originalImport && currentNextEnv.includes(generatedImport)) {
            const restored = currentNextEnv.replace(generatedImport, originalImport);
            if (restored === originalNextEnv) await writeFile(nextEnvPath, originalNextEnv, 'utf8');
          }
        }
      } catch {}
    }
    await releaseBuildLock();
  }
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
