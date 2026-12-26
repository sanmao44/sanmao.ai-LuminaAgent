import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { reuseRuntimeRestartBuildCaches, runtimeRestartBuildMessage } from '../scripts/runtime-restart-build.mjs';

test('restart build reports the current Next.js phase and static-page count', () => {
  assert.equal(runtimeRestartBuildMessage('Creating an optimized production build ...'), '正在编译生产代码…');
  assert.equal(runtimeRestartBuildMessage('Generating static pages using 13 workers (12/80)'), '正在生成静态页面（12/80）…');
  assert.equal(runtimeRestartBuildMessage('Compiled successfully in 11.3m'), '代码编译完成（11.3m），正在检查 TypeScript…');
});

test('restart build reuses compiler caches without sharing runtime caches', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'sanmao-restart-build-'));
  const sourceDist = path.join(root, '.next');
  const targetDist = path.join(root, '.next-runtime-restart-test');
  try {
    const webpackPack = path.join(sourceDist, 'cache', 'webpack', 'server-production', '0.pack');
    const swcPack = path.join(sourceDist, 'cache', 'swc', 'transform.pack');
    const runtimeCache = path.join(sourceDist, 'cache', 'images', 'image.pack');
    await mkdir(path.dirname(webpackPack), { recursive: true });
    await mkdir(path.dirname(swcPack), { recursive: true });
    await mkdir(path.dirname(runtimeCache), { recursive: true });
    await writeFile(webpackPack, 'webpack cache');
    await writeFile(swcPack, 'swc cache');
    await writeFile(runtimeCache, 'runtime cache');

    assert.equal(reuseRuntimeRestartBuildCaches(root, '.next', '.next-runtime-restart-test'), true);
    assert.equal(await readFile(path.join(targetDist, 'cache', 'webpack', 'server-production', '0.pack'), 'utf8'), 'webpack cache');
    assert.equal(await readFile(path.join(targetDist, 'cache', 'swc', 'transform.pack'), 'utf8'), 'swc cache');
    await assert.rejects(stat(path.join(targetDist, 'cache', 'images', 'image.pack')), { code: 'ENOENT' });
    const sourceStat = await stat(webpackPack);
    const targetStat = await stat(path.join(targetDist, 'cache', 'webpack', 'server-production', '0.pack'));
    assert.equal(targetStat.ino, sourceStat.ino);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
