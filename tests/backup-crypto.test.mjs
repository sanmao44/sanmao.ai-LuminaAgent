import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import ts from 'typescript';

const sourceUrl = new URL('../lib/backup-crypto.ts', import.meta.url);
const source = await readFile(sourceUrl, 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  fileName: sourceUrl.pathname,
}).outputText;
const crypto = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('encrypts and decrypts a backup payload with a separate password', () => {
  const payload = Buffer.from('SANMAO backup payload');
  const encrypted = crypto.encryptBackupPayload(payload, 'correct-local-password');
  assert.equal(crypto.isEncryptedBackup(encrypted), true);
  assert.deepEqual(crypto.decryptBackupPayload(encrypted, 'correct-local-password'), payload);
});

test('rejects short or incorrect backup passwords without exposing plaintext', () => {
  assert.throws(() => crypto.encryptBackupPayload(Buffer.from('x'), 'short'), /至少需要 12/);
  const encrypted = crypto.encryptBackupPayload(Buffer.from('secret'), 'correct-local-password');
  assert.throws(() => crypto.decryptBackupPayload(encrypted, 'wrong-local-password'), /密码错误或备份文件已被篡改/);
  const tampered = Buffer.from(encrypted);
  tampered[tampered.length - 1] ^= 1;
  assert.throws(() => crypto.decryptBackupPayload(tampered, 'correct-local-password'), /密码错误或备份文件已被篡改/);
});

test('decrypts the v1 envelope from disk without a full payload buffer', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sanmao-crypto-'));
  try {
    const payload = Buffer.alloc(2 * 1024 * 1024 + 31, 5);
    const encrypted = crypto.encryptBackupPayload(payload, 'correct-local-password');
    const input = join(root, 'input.backup');
    const output = join(root, 'output.archive');
    await writeFile(input, encrypted);
    assert.equal(await crypto.isEncryptedBackupFile(input), true);
    await crypto.decryptBackupFile(input, output, 'correct-local-password');
    assert.deepEqual(await readFile(output), payload);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test('encrypts file sources through a managed stream and checks the expected digest', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sanmao-crypto-source-integrity-'));
  try {
    const input = join(root, 'input.archive');
    const output = join(root, 'output.backup');
    const original = Buffer.from('same-size-source');
    await writeFile(input, original);
    await assert.rejects(crypto.encryptBackupFile(input, output, 'correct-local-password', { bytes: original.length, sha256: '0'.repeat(64) }), /source changed/);
    await assert.rejects(readFile(output), { code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('does not remove a pre-existing encryption output when exclusive creation fails', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sanmao-crypto-existing-output-'));
  try {
    const input = join(root, 'input.archive');
    const output = join(root, 'existing.backup');
    await writeFile(input, 'archive');
    await writeFile(output, 'keep-existing-output');
    await assert.rejects(crypto.encryptBackupFile(input, output, 'correct-local-password'));
    assert.equal(await readFile(output, 'utf8'), 'keep-existing-output');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('rejects a corrupted v1 authentication tag and removes its partial output without an unhandled stream error', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sanmao-crypto-corrupt-tag-'));
  try {
    const input = join(root, 'corrupted.backup');
    const output = join(root, 'partial.archive');
    const encrypted = crypto.encryptBackupPayload(Buffer.alloc(2 * 1024 * 1024 + 31, 7), 'correct-local-password');
    const newline = encrypted.indexOf(0x0a);
    const envelope = JSON.parse(encrypted.subarray(0, newline).toString('utf8'));
    const tag = Buffer.from(envelope.tag, 'base64url');
    tag[0] ^= 1;
    envelope.tag = tag.toString('base64url');
    const corrupted = Buffer.concat([Buffer.from(`${JSON.stringify(envelope)}\n`), encrypted.subarray(newline + 1)]);
    await writeFile(input, corrupted);

    await assert.rejects(crypto.decryptBackupFile(input, output, 'correct-local-password'), /密码错误或备份文件已被篡改/);
    await assert.rejects(readFile(output), { code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('rejects corrupted v1 ciphertext, removes partial output, and preserves a pre-existing output', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sanmao-crypto-corrupt-content-'));
  try {
    const input = join(root, 'corrupted.backup');
    const output = join(root, 'partial.archive');
    const encrypted = crypto.encryptBackupPayload(Buffer.alloc(2 * 1024 * 1024 + 31, 9), 'correct-local-password');
    const corrupted = Buffer.from(encrypted);
    const newline = corrupted.indexOf(0x0a);
    corrupted[newline + 1 + 1024] ^= 1;
    await writeFile(input, corrupted);

    await assert.rejects(crypto.decryptBackupFile(input, output, 'correct-local-password'), /密码错误或备份文件已被篡改/);
    await assert.rejects(readFile(output), { code: 'ENOENT' });

    await writeFile(output, 'preserve-existing-output');
    await assert.rejects(crypto.decryptBackupFile(input, output, 'correct-local-password'), { code: 'EEXIST' });
    assert.equal(await readFile(output, 'utf8'), 'preserve-existing-output');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

for (const code of ['ENOSPC', 'EIO']) {
  test(`encryption closes a pending input and preserves downstream ${code}`, async (t) => {
    const { default: fs } = await import('node:fs');
    const { syncBuiltinESMExports } = await import('node:module');
    const { Readable } = await import('node:stream');
    const root = await mkdtemp(join(tmpdir(), 'sanmao-crypto-io-'));
    const input = new Readable({ read() {} });
    const failure = Object.assign(new Error('simulated write failure'), { code });
    const createOutput = fs.createWriteStream;
    let output;
    const readMock = t.mock.method(fs, 'createReadStream', () => input);
    const writeMock = t.mock.method(fs, 'createWriteStream', (path, options) => {
      output = createOutput(path, { ...options, fs: {
        ...fs,
        write(_fd, _buffer, _offset, _length, _position, callback) { setImmediate(callback, failure); },
      } });
      return output;
    });
    syncBuiltinESMExports();
    let timer;
    let operation;
    try {
      operation = crypto.encryptBackupFile(join(root, 'input'), join(root, 'output'), 'correct-local-password');
      await Promise.race([
        assert.rejects(operation, (error) => error === failure),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('encryption write failure did not settle')), 1000); }),
      ]);
      assert.equal(input.destroyed, true);
      assert.equal(input.closed, true);
      assert.equal(output.closed, true);
      await assert.rejects(readFile(join(root, 'output')), { code: 'ENOENT' });
    } finally {
      clearTimeout(timer);
      input.destroy();
      await operation?.catch(() => undefined);
      readMock.mock.restore();
      writeMock.mock.restore();
      syncBuiltinESMExports();
      await rm(root, { recursive: true, force: true });
    }
  });
}

test('file crypto keeps missing-input and exclusive-output errors classified as I/O', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sanmao-crypto-io-classification-'));
  try {
    const input = join(root, 'input');
    const output = join(root, 'output');
    const missing = join(root, 'missing');
    await assert.rejects(crypto.encryptBackupFile(missing, output, 'correct-local-password'), { code: 'ENOENT' });
    await assert.rejects(readFile(output), { code: 'ENOENT' });
    await assert.rejects(crypto.decryptBackupFile(missing, output, 'correct-local-password'), { code: 'ENOENT' });
    await assert.rejects(readFile(output), { code: 'ENOENT' });
    await assert.rejects(crypto.verifyEncryptedBackupFile(missing, 'correct-local-password'), { code: 'ENOENT' });
    await writeFile(input, crypto.encryptBackupPayload(Buffer.from('payload'), 'correct-local-password'));
    await writeFile(output, 'preserve');
    await assert.rejects(crypto.decryptBackupFile(input, output, 'correct-local-password'), { code: 'EEXIST' });
    assert.equal(await readFile(output, 'utf8'), 'preserve');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('file encryption preserves the v1 envelope and expected digest on success', async () => {
  const { createHash } = await import('node:crypto');
  const root = await mkdtemp(join(tmpdir(), 'sanmao-crypto-roundtrip-'));
  try {
    for (const payload of [Buffer.alloc(0), Buffer.alloc(2 * 1024 * 1024 + 31, 6)]) {
      const input = join(root, 'input');
      const output = join(root, 'output');
      const expected = { bytes: payload.length, sha256: createHash('sha256').update(payload).digest('hex') };
      await writeFile(input, payload);
      await crypto.encryptBackupFile(input, output, 'correct-local-password', expected);
      assert.deepEqual(crypto.decryptBackupPayload(await readFile(output), 'correct-local-password'), payload);
      assert.deepEqual(await crypto.verifyEncryptedBackupFile(output, 'correct-local-password', expected), expected);
      await rm(output);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
