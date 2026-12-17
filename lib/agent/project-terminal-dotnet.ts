import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { PROJECT_DOTNET_DEPENDENCY_RESTORE_COMMAND } from '@/packages/contracts/project-terminal';

const MAX_PROJECT_FILE_BYTES = 2 * 1024 * 1024;
const MAX_PACKAGES_LOCK_BYTES = 20 * 1024 * 1024;
const DOTNET_PROJECT_EXTENSION = /\.(?:csproj|fsproj|vbproj)$/iu;

function isWithin(target: string, parent: string) {
  const relative = path.relative(parent, target);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function regularFile(directory: string, name: string, maxBytes = MAX_PROJECT_FILE_BYTES) {
  const file = path.join(directory, name);
  const metadata = lstatSync(file);
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > maxBytes) return undefined;
  const canonical = realpathSync.native(file);
  return isWithin(canonical, directory) ? file : undefined;
}

function oneProjectFile(directory: string) {
  const files = readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && DOTNET_PROJECT_EXTENSION.test(entry.name))
    .map(entry => entry.name);
  const hasSolution = readdirSync(directory, { withFileTypes: true })
    .some(entry => entry.isFile() && /\.(?:sln|slnx)$/iu.test(entry.name));
  if (files.length !== 1 || hasSolution) return undefined;
  return regularFile(directory, files[0]);
}

function projectFileMayExist(directory: string, name: string) {
  try {
    lstatSync(path.join(directory, name));
    return true;
  } catch (error) {
    return !(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
  }
}

function hasNugetSourceConfiguration(directory: string) {
  let current = path.resolve(directory);
  while (true) {
    for (const name of ['NuGet.Config', 'nuget.config', path.join('.nuget', 'NuGet.Config'), path.join('.nuget', 'nuget.config')]) {
      if (projectFileMayExist(current, name)) return true;
    }
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

function isSha512Base64(value: unknown) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]{86}==$|^[A-Za-z0-9+/]{87}=$/u.test(value)) return false;
  const digest = Buffer.from(value, 'base64');
  return digest.byteLength === 64 && digest.toString('base64') === value;
}

function lockHasVerifiedPackages(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const root = value as { version?: unknown; dependencies?: unknown };
  if (!Number.isInteger(root.version) || Number(root.version) < 1 || Number(root.version) > 2
    || !root.dependencies || typeof root.dependencies !== 'object' || Array.isArray(root.dependencies)) return false;

  let packageCount = 0;
  for (const framework of Object.values(root.dependencies)) {
    if (!framework || typeof framework !== 'object' || Array.isArray(framework)) return false;
    for (const [packageId, rawPackage] of Object.entries(framework)) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/u.test(packageId)
        || !rawPackage || typeof rawPackage !== 'object' || Array.isArray(rawPackage)) return false;
      const entry = rawPackage as { type?: unknown; resolved?: unknown; contentHash?: unknown };
      if (entry.type === 'Project') continue;
      if (entry.type !== 'Direct' && entry.type !== 'Transitive') return false;
      if (typeof entry.resolved !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)*$/u.test(entry.resolved)
        || !isSha512Base64(entry.contentHash)) return false;
      packageCount += 1;
      if (packageCount > 20_000) return false;
    }
  }
  return packageCount > 0;
}

export function dotnetSdkRecoveryEligible(command: string) {
  return /^dotnet(?:\.exe)?\s+(?:build|test|run|restore|publish|pack|new|tool|--info|--list-sdks|--list-runtimes|--version)\b/iu.test(command)
    && !/[;&|<>\x60\r\n]|\$\(/u.test(command);
}

export function trustedDotnetProject(directory: string) {
  try {
    if (hasNugetSourceConfiguration(directory)) return false;
    const project = oneProjectFile(directory);
    const lockfile = regularFile(directory, 'packages.lock.json', MAX_PACKAGES_LOCK_BYTES);
    if (!project || !lockfile) return false;
    return lockHasVerifiedPackages(JSON.parse(readFileSync(lockfile, 'utf8')) as unknown);
  } catch {
    return false;
  }
}

export function safeDotnetPackageCacheDirectory(directory: string, dataDirectory: string): string | undefined {
  try {
    mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
    const dataRoot = realpathSync.native(dataDirectory);
    const projectIdentity = process.platform === 'win32' ? directory.toLowerCase() : directory;
    const digest = createHash('sha256').update(projectIdentity).digest('hex');
    let current = dataRoot;
    for (const segment of ['agent', 'project-dependency-cache', 'nuget', digest, 'packages']) {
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
    return isWithin(canonical, dataRoot) ? canonical : undefined;
  } catch {
    return undefined;
  }
}

export function dotnetRestoreCommandFor(failedCommand: string) {
  if (!failedCommand || /[;&|<>`\r\n]|\$\(/u.test(failedCommand)) return undefined;
  if (!/^dotnet(?:\.exe)?\s+(?:build|test|run|publish|pack)\b/iu.test(failedCommand)
    || /(?:^|\s)--no-restore(?:\s|$)/iu.test(failedCommand)) return undefined;
  return PROJECT_DOTNET_DEPENDENCY_RESTORE_COMMAND;
}

/** Read the nearest SDK pin without looking outside an explicitly authorized project root. */
export function requestedDotnetSdkVersion(directory: string, authorizedRoots: readonly string[]): string | null | undefined {
  try {
    const project = realpathSync.native(directory);
    const roots = authorizedRoots.flatMap((root) => {
      try {
        const canonical = realpathSync.native(root);
        return isWithin(project, canonical) ? [canonical] : [];
      } catch { return []; }
    }).sort((left, right) => right.length - left.length);
    const root = roots[0];
    if (!root) return undefined;

    let current = project;
    while (isWithin(current, root)) {
      if (projectFileMayExist(current, 'global.json')) {
        const file = regularFile(current, 'global.json', 64 * 1024);
        if (!file) return null;
        let value: unknown;
        try { value = JSON.parse(readFileSync(file, 'utf8')) as unknown; }
        catch { return null; }
        if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
        const sdk = (value as { sdk?: unknown }).sdk;
        if (sdk === undefined) return undefined;
        if (!sdk || typeof sdk !== 'object' || Array.isArray(sdk)) return null;
        const version = (sdk as { version?: unknown }).version;
        if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/u.test(version)) return null;
        return version;
      }
      if (current === root) break;
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
    return undefined;
  } catch { return undefined; }
}
