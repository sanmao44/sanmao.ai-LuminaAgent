import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTsRequireSuite } from './ts-require.mjs';

test('sharing transpilation never shares module state, injected bindings, or stale code', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sanmao-loader-suite-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const makeLoader = createTsRequireSuite();
  const fixture = n => writeFile(join(dir, 'counter.ts'), `
    import { step } from 'injected';
    let value: number = ${n};
    export const next = () => value += step;
  `);
  const load = step => makeLoader(dir, { injected: { step } });
  await fixture(0);
  const first = load(1);
  assert.equal(first('./counter').next(), 1);
  assert.equal(first('./counter').next(), 2);
  assert.equal(load(5)('./counter').next(), 5);
  await fixture(4);
  assert.equal(load(5)('./counter').next(), 9);
  assert.equal(first('./counter').next(), 3);
});
