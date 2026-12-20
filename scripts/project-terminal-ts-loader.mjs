import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function resolveFile(specifier, context, nextResolve) {
  try {
    return nextResolve(specifier, context);
  } catch (error) {
    if (!error || error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    const candidates = ['.ts', '.js', '.mjs'].map((extension) => `${specifier}${extension}`);
    for (const candidate of candidates) {
      try { return nextResolve(candidate, context); } catch (candidateError) {
        if (!candidateError || candidateError.code !== 'ERR_MODULE_NOT_FOUND') throw candidateError;
      }
    }
    throw error;
  }
}

export function resolve(specifier, context, nextResolve) {
  const resolved = specifier.startsWith('@/') ? pathToFileURL(path.join(root, specifier.slice(2))).href : specifier;
  return resolveFile(resolved, context, nextResolve);
}
