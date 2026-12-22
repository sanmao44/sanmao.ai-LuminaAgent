const MAX_BUN_LOCKFILE_BYTES = 20 * 1024 * 1024;
const MAX_JSONC_NODES = 500_000;
const MAX_JSONC_DEPTH = 64;
const SRI_LENGTHS: Record<string, number> = { sha256: 32, sha384: 48, sha512: 64 };

const NPM_PACKAGE_ID = /^(?:@[a-z0-9][a-z0-9._-]{0,99}\/)?[a-z0-9][a-z0-9._-]{0,99}@(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;
const NPM_PACKAGE_KEY = /^(?:@[a-z0-9][a-z0-9._-]{0,99}\/)?[a-z0-9][a-z0-9._-]{0,99}(?:@(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)?$/u;

type JsoncObject = { [key: string]: unknown };

/** Parse only bounded JSONC and reject duplicate keys before a lockfile reaches Bun. */
export function parseBunLockfileJsonc(text: string): unknown {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_BUN_LOCKFILE_BYTES) return undefined;
  let index = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let nodes = 0;

  const fail = (): never => { throw new Error('Invalid Bun lockfile JSONC'); };
  const skipSpaceAndComments = () => {
    while (index < text.length) {
      const current = text[index];
      if (current === ' ' || current === '\t' || current === '\r' || current === '\n') {
        index += 1;
        continue;
      }
      if (current !== '/') return;
      const next = text[index + 1];
      if (next === '/') {
        index += 2;
        while (index < text.length && text[index] !== '\r' && text[index] !== '\n') index += 1;
        continue;
      }
      if (next === '*') {
        const end = text.indexOf('*/', index + 2);
        if (end < 0) fail();
        index = end + 2;
        continue;
      }
      return;
    }
  };
  const readString = (): string => {
    if (text[index] !== '"') fail();
    const start = index++;
    while (index < text.length) {
      const code = text.charCodeAt(index);
      if (code < 0x20) fail();
      const current = text[index++];
      if (current === '\\') {
        if (index >= text.length) fail();
        index += 1;
      } else if (current === '"') {
        try {
          const value: unknown = JSON.parse(text.slice(start, index));
          return typeof value === 'string' ? value : fail();
        } catch { return fail(); }
      }
    }
    return fail();
  };
  const parseValue = (depth: number): unknown => {
    if (depth > MAX_JSONC_DEPTH || ++nodes > MAX_JSONC_NODES) fail();
    skipSpaceAndComments();
    const current = text[index];
    if (current === '{') {
      index += 1;
      const result = Object.create(null) as JsoncObject;
      const keys = new Set<string>();
      skipSpaceAndComments();
      if (text[index] === '}') { index += 1; return result; }
      for (;;) {
        skipSpaceAndComments();
        if (text[index] !== '"') fail();
        const key = readString();
        if (keys.has(key)) fail();
        keys.add(key);
        skipSpaceAndComments();
        if (text[index++] !== ':') fail();
        result[key] = parseValue(depth + 1);
        skipSpaceAndComments();
        if (text[index] === '}') { index += 1; return result; }
        if (text[index++] !== ',') fail();
        skipSpaceAndComments();
        if (text[index] === '}') { index += 1; return result; }
      }
    }
    if (current === '[') {
      index += 1;
      const result: unknown[] = [];
      skipSpaceAndComments();
      if (text[index] === ']') { index += 1; return result; }
      for (;;) {
        result.push(parseValue(depth + 1));
        skipSpaceAndComments();
        if (text[index] === ']') { index += 1; return result; }
        if (text[index++] !== ',') fail();
        skipSpaceAndComments();
        if (text[index] === ']') { index += 1; return result; }
      }
    }
    if (current === '"') return readString();
    if (text.startsWith('true', index)) { index += 4; return true; }
    if (text.startsWith('false', index)) { index += 5; return false; }
    if (text.startsWith('null', index)) { index += 4; return null; }
    const number = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/u.exec(text.slice(index));
    if (number) {
      index += number[0].length;
      const value = Number(number[0]);
      if (!Number.isFinite(value)) fail();
      return value;
    }
    return fail();
  };

  try {
    skipSpaceAndComments();
    const result = parseValue(0);
    skipSpaceAndComments();
    return index === text.length ? result : undefined;
  } catch {
    return undefined;
  }
}

function trustedRegistry(value: string) {
  if (value === '') return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'registry.npmjs.org'
      && !url.username && !url.password && !url.port && !url.search && !url.hash
      && (url.pathname === '' || url.pathname.startsWith('/'));
  } catch { return false; }
}

function validIntegrity(value: string) {
  const entries = value.trim().split(/\s+/u);
  return entries.every((entry) => {
    const match = /^(sha256|sha384|sha512)-([A-Za-z0-9+/]+={0,2})$/u.exec(entry);
    if (!match) return false;
    const digest = Buffer.from(match[2], 'base64');
    return digest.length === SRI_LENGTHS[match[1]]
      && digest.toString('base64').replace(/=+$/u, '') === match[2].replace(/=+$/u, '');
  });
}

function record(value: unknown): value is JsoncObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/** Accept only Bun's text lockfile with one workspace and checksummed public npm packages. */
export function bunLockfileHasOnlyPublicNpmPackages(text: string) {
  const lock = parseBunLockfileJsonc(text);
  if (!record(lock) || lock.lockfileVersion !== 2) return false;
  if (lock.configVersion !== undefined
    && (typeof lock.configVersion !== 'number' || !Number.isSafeInteger(lock.configVersion) || lock.configVersion < 0 || lock.configVersion > 100)) return false;
  if (!record(lock.workspaces) || Object.keys(lock.workspaces).length !== 1 || !record(lock.workspaces[''])) return false;
  if (!record(lock.packages)) return false;
  const entries = Object.entries(lock.packages);
  if (!entries.length) return false;
  return entries.every(([key, value]) => {
    if (!NPM_PACKAGE_KEY.test(key) || !Array.isArray(value) || value.length !== 4) return false;
    const [packageId, registry, metadata, integrity] = value;
    return typeof packageId === 'string' && NPM_PACKAGE_ID.test(packageId)
      && typeof registry === 'string' && trustedRegistry(registry)
      && record(metadata) && typeof integrity === 'string' && validIntegrity(integrity);
  });
}
