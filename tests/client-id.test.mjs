import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

async function loadTypeScript(path) {
  const sourceUrl = new URL(path, import.meta.url);
  const source = await readFile(sourceUrl, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    fileName: sourceUrl.pathname,
  }).outputText;
  return import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
}

const clientIds = await loadTypeScript('../lib/client-id.ts');

test('createClientUuid prefers the native UUID API when available', () => {
  let calls = 0;
  const expected = '12345678-1234-4234-9234-123456789abc';
  const cryptoApi = {
    randomUUID: () => {
      calls += 1;
      return expected;
    },
    getRandomValues: () => {
      throw new Error('native UUID API should be used');
    },
  };

  assert.equal(clientIds.createClientUuid(cryptoApi), expected);
  assert.equal(calls, 1);
});

test('createClientUuid makes a valid version 4 UUID with getRandomValues alone', () => {
  let sequence = 0;
  const cryptoApi = {
    getRandomValues: (bytes) => {
      for (let index = 0; index < bytes.length; index += 1) bytes[index] = (index + sequence) & 0xff;
      sequence += 1;
      return bytes;
    },
  };

  const first = clientIds.createClientUuid(cryptoApi);
  const second = clientIds.createClientUuid(cryptoApi);
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(first, second);
});
