import { rmSync, existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const BUILD_ROOT = path.join(process.cwd(), '.data', 'lib-test-build');
// node --test 并行跑多个文件，每个进程只清理自己的子目录。
const PROCESS_ROOT = path.join(BUILD_ROOT, String(process.pid));

process.on('exit', () => {
  try { rmSync(PROCESS_ROOT, { recursive: true, force: true }); } catch {}
});

/**
 * 把若干 lib 模块转译到临时目录，让测试直接跑真实的 TS 实现（包括它们之间的相对 import）。
 * 调用方按依赖顺序给出模块列表；返回入口模块和一个从同一目录加载其它模块的 load()，
 * 这样同一个模块只实例化一次，存储层的内存状态（写入队列）与线上行为一致。
 */
export async function buildLibModules(modules, entry) {
  const outDir = path.join(PROCESS_ROOT, `${Date.now()}-${Math.round(Math.random() * 1e6)}`);
  try {
    // data-paths is a shared dependency of stores that resolve their durable
    // data directory at module load time. Keep it in the isolated build even
    // when a test only names the store entry point.
    const targets = [...new Set(['lib/data-paths', 'lib/database/sqlite', 'lib/file-lock', 'lib/svg-image', 'lib/avif-image', ...modules])];
    for (const target of targets) {
      const compiled = ts.transpileModule(await readFile(path.join(process.cwd(), `${target}.ts`), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        fileName: `${target}.ts`,
      }).outputText;
      const relativeTarget = target.startsWith('lib/') ? target.slice('lib/'.length) : target;
      const targetRoot = target.startsWith('packages/') ? PROCESS_ROOT : outDir;
      const file = path.join(targetRoot, `${relativeTarget}.mjs`);
      const sourceFile = path.resolve(process.cwd(), `${target}.ts`);
      const packagesRoot = path.resolve(process.cwd(), 'packages');
      const rewritten = compiled.replace(/(from\s+)(["'])(\.[^"']*)(["'])/g, (match, keyword, open, specifier, close) => {
        if (specifier.endsWith('.mjs')) return match;
        const importedSource = path.resolve(path.dirname(sourceFile), specifier);
        const packageRelative = path.relative(packagesRoot, importedSource);
        if (packageRelative !== '..' && !packageRelative.startsWith(`..${path.sep}`) && !path.isAbsolute(packageRelative)) {
          const packageTarget = path.join(PROCESS_ROOT, 'packages', `${packageRelative}.mjs`);
          let relative = path.relative(path.dirname(file), packageTarget).split(path.sep).join('/');
          if (!relative.startsWith('.')) relative = `./${relative}`;
          return `${keyword}${open}${relative}${close}`;
        }
        return `${keyword}${open}${specifier}.mjs${close}`;
      });
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, rewritten);
    }
    const findByBasename = async (root, base) => {
      for (const entry of await readdir(root, { withFileTypes: true })) {
        const candidate = path.join(root, entry.name);
        if (entry.isDirectory()) { const found = await findByBasename(candidate, base); if (found) return found; }
        else if (entry.name === `${base}.mjs`) return candidate;
      }
      return null;
    };
    const load = async (name) => {
      const nested = path.join(outDir, `${name}.mjs`);
      const shared = path.join(PROCESS_ROOT, `${name}.mjs`);
      const direct = path.join(outDir, `${path.basename(name)}.mjs`);
      const target = existsSync(nested) ? nested : existsSync(shared) ? shared : existsSync(direct) ? direct
        : await findByBasename(outDir, path.basename(name)) || await findByBasename(PROCESS_ROOT, path.basename(name));
      if (!target) throw new Error(`test module not built: ${name}`);
      return import(pathToFileURL(target).href);
    };
    return { main: await load(entry), load };
  } catch (error) {
    await rm(outDir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}
