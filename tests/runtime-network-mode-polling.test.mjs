import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../components/runtime-network-mode-polling.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
}).outputText;
const polling = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('network mode status polling is faster only while a switch is active', () => {
  assert.equal(polling.getRuntimeStatusPollIntervalMs(true), 500);
  assert.equal(polling.getRuntimeStatusPollIntervalMs(false), 1_500);
});
