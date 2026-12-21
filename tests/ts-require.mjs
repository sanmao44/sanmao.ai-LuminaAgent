import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

// Windows 上 fileURLToPath 之外的 pathname 可能形如 "/C:/x"，path.isAbsolute 会误判并拼出畸形路径。
function normalizePath(target) {
  if (process.platform === 'win32' && /^[/\\][A-Za-z]:[/\\]/.test(target)) return target.slice(1);
  return target;
}

/**
 * 让“按 CommonJS 方式实例化 TS 模块”的测试也能解析项目内的相对 TS 依赖。
 * 返回值可直接当成 require 传给 new Function('require', ...)。
 */
export function createTsRequire(baseDir, overrides = {}) {
  return loadTsModules(baseDir, overrides);
}

// A suite with hundreds of isolated Agent instances can reuse the compiler's
// output, never module exports, mocks, side effects or a previous source version.
export function createTsRequireSuite() {
  const outputByFile = new Map();
  return (baseDir, overrides = {}) => loadTsModules(baseDir, overrides, outputByFile);
}

function loadTsModules(baseDir, overrides, outputByFile) {
  // Windows 上来自 fileURLToPath 之外的路径可能带前导斜杠，先归一化再解析依赖。
  const base = path.resolve(normalizePath(baseDir));
  let projectRoot = base;
  while (!existsSync(path.join(projectRoot, 'packages')) && path.dirname(projectRoot) !== projectRoot) {
    projectRoot = path.dirname(projectRoot);
  }
  const nodeRequire = createRequire(path.join(base, 'noop.cjs'));
  const cache = new Map();

  /**
   * 项目里用 tsconfig 的 `@/lib/...` 指项目内的模块，和 lib/ 的目录结构一一对应。
   * 装载器只认相对路径时，被实例化的模块一旦引入带别名的依赖（store.ts 引 approval.ts 就是），
   * 测试会崩在 MODULE_NOT_FOUND，而且报出来的是别名，看不出真正原因。
   */
  const aliasFile = (specifier) => {
    const candidates = (root, relative) => {
      const stem = path.join(projectRoot, root, normalizePath(relative));
      return [`${stem}.ts`, path.join(stem, 'index.ts')];
    };
    if (specifier.startsWith('@/lib/')) {
      const [file] = candidates('lib', specifier.slice('@/lib/'.length));
      return existsSync(file) ? file : candidates('lib', specifier.slice('@/lib/'.length))[1];
    }
    if (specifier.startsWith('@/packages/')) {
      const [file] = candidates('packages', specifier.slice('@/packages/'.length));
      return existsSync(file) ? file : candidates('packages', specifier.slice('@/packages/'.length))[1];
    }
    if (specifier.startsWith('@/apps/')) {
      const [file] = candidates('apps', specifier.slice('@/apps/'.length));
      return existsSync(file) ? file : candidates('apps', specifier.slice('@/apps/'.length))[1];
    }
    if (specifier.startsWith('@/components/')) {
      const stem = path.join(projectRoot, specifier.slice(2));
      return [`${stem}.ts`, `${stem}.tsx`, path.join(stem, 'index.ts'), path.join(stem, 'index.tsx')].find(existsSync) || `${stem}.tsx`;
    }
    return null;
  };

  const load = (id) => {
    const normalized = normalizePath(id);
    if (Object.prototype.hasOwnProperty.call(overrides, normalized)) return overrides[normalized];
    const aliased = aliasFile(normalized);
    if (!aliased && !normalized.startsWith('.') && !path.isAbsolute(normalized)) return nodeRequire(id);
    const resolved = aliased || (path.isAbsolute(normalized) ? normalized : path.resolve(base, normalized));
    if (path.extname(resolved) === '.json') {
      if (cache.has(resolved)) return cache.get(resolved).exports;
      const module = { exports: JSON.parse(readFileSync(resolved, 'utf8')) };
      cache.set(resolved, module);
      return module.exports;
    }
    const file = /\.(?:tsx?|mts|cts)$/u.test(resolved)
      ? resolved
      : existsSync(`${resolved}.ts`)
        ? `${resolved}.ts`
        : `${resolved}.tsx`;
    if (cache.has(file)) return cache.get(file).exports;
    const source = readFileSync(file, 'utf8');
    const prior = outputByFile?.get(file);
    const compiled = prior?.source === source ? prior.compiled : ts.transpileModule(source, {
      compilerOptions: {
        esModuleInterop: true,
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
      fileName: file,
    }).outputText;
    if (outputByFile && prior?.source !== source) outputByFile.set(file, { source, compiled });
    const module = { exports: {} };
    cache.set(file, module);
    const localRequire = (next) => {
      const normalizedNext = normalizePath(next);
      if (normalizedNext.endsWith('.css')) return {};
      if (Object.prototype.hasOwnProperty.call(overrides, normalizedNext)) return overrides[normalizedNext];
      if (aliasFile(normalizedNext)) return load(normalizedNext);
      return normalizedNext.startsWith('.') || path.isAbsolute(normalizedNext)
        ? load(path.resolve(path.dirname(file), normalizedNext))
        : nodeRequire(normalizedNext);
    };
    new Function('require', 'module', 'exports', compiled)(localRequire, module, module.exports);
    return module.exports;
  };

  return load;
}
