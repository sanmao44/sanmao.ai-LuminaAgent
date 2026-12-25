import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildProductionApp } from '../scripts/build-app.mjs';

test('successful production builds stamp the fingerprint captured before compilation', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-build-marker-'));
  try {
    const buildDirectory = path.join(root, '.next');
    await mkdir(buildDirectory, { recursive: true });
    await writeFile(path.join(buildDirectory, 'BUILD_ID'), 'build-id');

    const exitCode = await buildProductionApp({
      root,
      distDirectory: '.next',
      fingerprint: async () => 'a'.repeat(64),
      runBuild: async () => 0,
    });

    assert.equal(exitCode, 0);
    assert.equal(await readFile(path.join(buildDirectory, '.sanmao-source-fingerprint'), 'ascii'), 'a'.repeat(64));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('failed production builds do not stamp a current source fingerprint', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-build-marker-'));
  try {
    const buildDirectory = path.join(root, '.next');
    await mkdir(buildDirectory, { recursive: true });

    const exitCode = await buildProductionApp({
      root,
      distDirectory: '.next',
      fingerprint: async () => 'b'.repeat(64),
      runBuild: async () => 1,
    });

    assert.equal(exitCode, 1);
    await assert.rejects(readFile(path.join(buildDirectory, '.sanmao-source-fingerprint')));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
