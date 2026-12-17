import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { PROJECT_CARGO_DEPENDENCY_RESTORE_COMMAND } from '@/packages/contracts/project-terminal';

const MAX_CARGO_MANIFEST_BYTES = 1024 * 1024;
const MAX_CARGO_LOCKFILE_BYTES = 20 * 1024 * 1024;

function insideProject(file: string, directory: string) {
  const relative = path.relative(directory, file);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function regularProjectFile(directory: string, name: string, maxBytes: number) {
  const file = path.join(directory, name);
  const metadata = lstatSync(file);
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > maxBytes) return undefined;
  const canonical = realpathSync.native(file);
  return insideProject(canonical, directory) ? file : undefined;
}

export function hasCargoManifest(directory: string) {
  try {
    return Boolean(regularProjectFile(directory, 'Cargo.toml', MAX_CARGO_MANIFEST_BYTES));
  } catch {
    return false;
  }
}

function projectFileMayExist(directory: string, name: string) {
  try {
    lstatSync(path.join(directory, name));
    return true;
  } catch (error) {
    return !(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
  }
}

export function safeCargoCacheDirectory(directory: string, dataDirectory: string): string | undefined {
  try {
    mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
    const dataRoot = realpathSync.native(dataDirectory);
    const projectIdentity = process.platform === 'win32' ? directory.toLowerCase() : directory;
    const digest = createHash('sha256').update(projectIdentity).digest('hex');
    let current = dataRoot;
    for (const segment of ['agent', 'project-dependency-cache', 'cargo', digest]) {
      current = path.join(current, segment);
      try {
        const metadata = lstatSync(current);
        if (!metadata.isDirectory() || metadata.isSymbolicLink()) return undefined;
      } catch (error) {
        if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') return undefined;
        try { mkdirSync(current, { mode: 0o700 }); }
        catch (createError) {
          if (!createError || typeof createError !== 'object' || !('code' in createError) || createError.code !== 'EEXIST') return undefined;
        }
        const metadata = lstatSync(current);
        if (!metadata.isDirectory() || metadata.isSymbolicLink()) return undefined;
      }
    }
    const canonical = realpathSync.native(current);
    return insideProject(canonical, dataRoot) ? canonical : undefined;
  } catch {
    return undefined;
  }
}

export function cargoCacheHasNoConfiguration(directory: string) {
  for (const name of ['config', 'config.toml', 'credentials', 'credentials.toml']) {
    try {
      lstatSync(path.join(directory, name));
      return false;
    } catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') return false;
    }
  }
  return true;
}

function cargoSourceConfigurationIsDefault(directory: string) {
  let current = path.resolve(directory);
  while (true) {
    for (const name of ['config', 'config.toml']) {
      if (projectFileMayExist(current, path.join('.cargo', name))) return false;
    }
    const parent = path.dirname(current);
    if (parent === current) return true;
    current = parent;
  }
}

export function trustedCargoLockfile(directory: string) {
  try {
    const manifest = regularProjectFile(directory, 'Cargo.toml', MAX_CARGO_MANIFEST_BYTES);
    const lockfile = regularProjectFile(directory, 'Cargo.lock', MAX_CARGO_LOCKFILE_BYTES);
    if (!manifest || !lockfile || !cargoSourceConfigurationIsDefault(directory)) return false;
    const lock = readFileSync(lockfile, 'utf8').replace(/^\uFEFF/u, '');
    if (!/^version = [34]\s*$/mu.test(lock)) return false;
    const packages: string[][] = [];
    let current: string[] | undefined;
    for (const line of lock.split(/\r?\n/u)) {
      if (line.trim() === '[[package]]') {
        current = [];
        packages.push(current);
      } else if (current) current.push(line);
    }
    if (!packages.length) return false;
    let cratesIoPackageCount = 0;
    for (const lines of packages) {
      const block = lines.join('\n');
      if (!/^name = "[^"\r\n]+"$/mu.test(block) || !/^version = "\d[^"\r\n]*"$/mu.test(block)) return false;
      const source = /^source = "([^"\r\n]+)"$/mu.exec(block)?.[1];
      const checksum = /^checksum = "([a-f0-9]{64})"$/mu.exec(block)?.[1];
      if (!source) {
        if (checksum) return false;
        continue;
      }
      if (!['registry+https://github.com/rust-lang/crates.io-index', 'registry+https://index.crates.io/'].includes(source)
        || !checksum) return false;
      cratesIoPackageCount += 1;
    }
    return cratesIoPackageCount > 0;
  } catch {
    return false;
  }
}

export function cargoRestoreCommandFor(failedCommand: string) {
  if (!failedCommand || /[;&|<>`\r\n]|\$\(/u.test(failedCommand)) return undefined;
  return /^cargo(?:\.exe)?\s+(?:test|run|build|check|clippy|doc|bench|metadata)\b/iu.test(failedCommand)
    ? PROJECT_CARGO_DEPENDENCY_RESTORE_COMMAND : undefined;
}
