/** Runtime status and stock launchers must hash the same files in the same order. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const SOURCE_DIRECTORIES = ['app', 'apps', 'components', 'lib', 'packages', 'public'];
const SOURCE_FILES = ['instrumentation.ts', 'instrumentation.node.ts', 'next.config.ts', 'next.config.js', 'tsconfig.json', 'package.json', 'package-lock.json'];
const DEFAULT_CONCURRENCY = 8;
const GENERATED_NEXT_TYPES_INCLUDE = /^\s*"\.next[^"/\\]*(?:[/\\](?:dev[/\\])?types)[/\\]\*\*[/\\]\*\.ts"\s*,?\s*$/u;

function fingerprintContent(relativePath: string, contents: Buffer) {
  if (relativePath !== 'tsconfig.json') return contents;

  // Next appends the active distDir's generated types to tsconfig during build.
  // A unique runtime restart distDir would otherwise make the just-built source
  // fingerprint stale before the service starts. Keep authored compiler options
  // and include entries in the fingerprint; omit only generated type globs.
  let inIncludeArray = false;
  const lines = contents.toString('utf8').split(/(?<=\n)/u);
  const normalized = lines.filter((line) => {
    if (!inIncludeArray && /"include"\s*:\s*\[/u.test(line)) inIncludeArray = true;
    if (inIncludeArray && GENERATED_NEXT_TYPES_INCLUDE.test(line)) return false;
    if (inIncludeArray && /^\s*\]\s*,?\s*(?:\/\/.*)?(?:\r?\n)?$/u.test(line)) inIncludeArray = false;
    return true;
  }).join('').replace(/,(?=\s*\])/gu, '');
  return Buffer.from(normalized, 'utf8');
}

async function collectSourceFiles(root: string) {
  const files: string[] = [];

  async function visit(directory: string) {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return;
      throw error;
    }

    for (const entry of entries) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && entry.name !== '.next') await visit(fullPath);
      }
      else if (entry.isFile()) files.push(fullPath);
    }
  }

  for (const directory of SOURCE_DIRECTORIES) await visit(path.join(root, directory));
  for (const name of SOURCE_FILES) {
    const fullPath = path.join(root, name);
    if (existsSync(fullPath) && (await stat(fullPath)).isFile()) files.push(fullPath);
  }
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.name.startsWith('.env') && entry.isFile()) files.push(path.join(root, entry.name));
  }

  return files.sort();
}

export async function fingerprintRuntimeSources(rootPath: string, { concurrency = DEFAULT_CONCURRENCY } = {}) {
  const root = path.resolve(rootPath);
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError('concurrency must be a positive integer');
  }

  const files = await collectSourceFiles(root);
  const hash = createHash('sha256');

  for (let start = 0; start < files.length; start += concurrency) {
    const batch = files.slice(start, start + concurrency);
    const contents = await Promise.all(batch.map((file) => readFile(file)));
    for (let offset = 0; offset < batch.length; offset += 1) {
      const relativePath = path.relative(root, batch[offset]).split(path.sep).join('/');
      hash.update(relativePath);
      hash.update('\0');
      hash.update(fingerprintContent(relativePath, contents[offset]));
      hash.update('\0');
    }
  }

  return hash.digest('hex');
}
