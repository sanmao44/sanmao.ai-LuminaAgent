#!/usr/bin/env node
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Supported Node runtimes load this same dependency-free adapter without a build.
export const { fingerprintRuntimeSources: calculateSourceFingerprint } = createRequire(import.meta.url)('../lib/runtime-source-fingerprint.ts');

function argument(name, args = process.argv.slice(2)) {
  const index = args.indexOf(name);
  return index >= 0 ? String(args[index + 1] || '').trim() : '';
}

async function main() {
  const args = process.argv.slice(2);
  const root = argument('--root', args) || process.cwd();
  const fingerprint = await calculateSourceFingerprint(root);
  process.stdout.write(fingerprint + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
