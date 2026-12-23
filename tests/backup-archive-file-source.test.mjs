import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import test from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import ts from 'typescript';

const sourceUrl = new URL('../lib/backup-archive.ts', import.meta.url);
const source = await readFile(sourceUrl, 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  fileName: sourceUrl.pathname,
}).outputText;
const archive = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('disk-backed archive source round trips through the streaming tar writer', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sanmao-backup-'));
  try {
    const file = join(root, 'large.bin');
    const data = Buffer.alloc(2 * 1024 * 1024 + 17, 9);
    await writeFile(file, data);
    const created = await archive.createBackupArchive([{ name: 'videos/large.bin', filePath: file, size: data.length }]);
    const restored = await archive.extractBackupArchiveStreaming(created);
    assert.deepEqual(restored[0].data, data);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('checksummed file sources round trip alongside legacy Buffer and empty sources', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sanmao-backup-source-'));
  try {
    const data = Buffer.alloc(2 * 1024 * 1024 + 17, 5);
    const filePath = join(root, 'source.bin');
    const emptyPath = join(root, 'empty.bin');
    await writeFile(filePath, data);
    await writeFile(emptyPath, Buffer.alloc(0));
    const entries = [
      { name: 'source.bin', filePath, size: data.length, sha256: archive.sha256(data) },
      { name: 'empty.bin', filePath: emptyPath, size: 0, sha256: archive.sha256(Buffer.alloc(0)) },
      { name: 'legacy-empty.bin', filePath: emptyPath, size: 0 },
      { name: 'buffer.bin', data: Buffer.from('legacy buffer') },
      { name: 'empty-buffer.bin', data: Buffer.alloc(0) },
    ];
    const restored = await archive.extractBackupArchiveStreaming(await archive.createBackupArchive(entries));
    assert.deepEqual(restored, entries.map((entry) => ({
      name: entry.name,
      data: 'data' in entry ? entry.data : entry.size ? data : Buffer.alloc(0),
    })));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

for (const scenario of [
  { name: 'same-length replacement', original: 'before', replacement: 'AFTER!', checksum: true },
  { name: 'growth', original: 'before', replacement: 'before-more', checksum: true },
  { name: 'truncation', original: 'before', replacement: 'be', checksum: true },
  { name: 'zero-byte growth', original: '', replacement: 'new', checksum: true },
  { name: 'zero-byte growth without a checksum', original: '', replacement: 'new', checksum: false },
  { name: 'missing file', original: 'before', checksum: true },
  { name: 'missing zero-byte file', original: '', checksum: true },
]) {
  test(`archive stream rejects ${scenario.name} and closes its destination`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'sanmao-backup-source-change-'));
    try {
      const filePath = join(root, 'source.bin');
      await writeFile(filePath, scenario.original);
      const { size } = await stat(filePath);
      const { sha256 } = await archive.describeBackupSource({ name: 'source.bin', filePath, size });
      const entry = { name: 'source.bin', filePath, size, ...(scenario.checksum ? { sha256 } : {}) };
      if ('replacement' in scenario) await writeFile(filePath, scenario.replacement);
      else await rm(filePath);

      const input = Readable.from(archive.createBackupArchiveStream([entry]));
      const output = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
      await assert.rejects(pipeline(input, output), 'replacement' in scenario
        ? /备份文件在读取期间发生变化：source\.bin/
        : { code: 'ENOENT' });
      assert.equal(input.destroyed, true);
      assert.equal(output.destroyed, true);
      assert.equal(output.writableFinished, false);
      assert.equal(output.closed, true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

test('extracts archive entries to staging files with checksums', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sanmao-backup-stage-'));
  try {
    const data = Buffer.alloc(2 * 1024 * 1024 + 17, 3);
    const archiveBytes = await archive.createBackupArchive([{ name: 'videos/large.bin', data }]);
    const archivePath = join(root, 'archive.gz');
    const stage = join(root, 'entries');
    await writeFile(archivePath, archiveBytes);
    const entries = await archive.extractBackupArchiveFile(archivePath, stage);
    assert.equal(entries[0].size, data.length);
    assert.equal(entries[0].sha256, archive.sha256(data));
    assert.deepEqual(await readFile(entries[0].filePath), data);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

async function withArchive(bytes, run) {
  const root = await mkdtemp(join(tmpdir(), 'sanmao-backup-limits-'));
  const archivePath = join(root, 'archive.gz');
  const stage = join(root, 'entries');
  try {
    await writeFile(archivePath, bytes);
    await run({ root, archivePath, stage });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function rejectsWithoutStaging(archivePath, stage, options, pattern) {
  await assert.rejects(archive.extractBackupArchiveFile(archivePath, stage, options), pattern);
  await assert.rejects(stat(stage), { code: 'ENOENT' });
  assert.ok((await stat(archivePath)).isFile());
}

test('disk extraction accepts exact limits and each optional override stays local to its call', async () => {
  const entries = [{ name: 'a', data: Buffer.from('1234') }, { name: 'b', data: Buffer.alloc(0) }];
  const bytes = await archive.createBackupArchive(entries);
  await withArchive(bytes, async ({ archivePath, stage }) => {
    const extracted = await archive.extractBackupArchiveFile(archivePath, stage, {
      maxExpandedBytes: gunzipSync(bytes).length, maxEntryBytes: 4, maxEntries: 2,
    });
    assert.deepEqual(extracted.map(({ name, size }) => ({ name, size })), [{ name: 'a', size: 4 }, { name: 'b', size: 0 }]);
    assert.deepEqual(await readFile(extracted[0].filePath), entries[0].data);
    assert.equal(extracted[1].sha256, archive.sha256(Buffer.alloc(0)));
  });
  for (const [limits, pattern] of [
    [{ maxEntryBytes: 3 }, /单条目字节数超过上限 3/],
    [{ maxEntries: 1 }, /条目数量超过上限 1/],
    [{ maxExpandedBytes: gunzipSync(bytes).length - 1 }, /展开字节数超过/],
  ]) {
    await withArchive(bytes, async ({ archivePath, stage }) => {
      await rejectsWithoutStaging(archivePath, stage, limits, pattern);
      assert.equal((await archive.extractBackupArchiveFile(archivePath, stage)).length, 2);
    });
  }
});

test('disk extraction rejects duplicate names after writing an entry and removes staging', async () => {
  for (const name of ['manifest.json', 'skills/' + 'nested/'.repeat(20) + 'empty.md']) {
    const bytes = await archive.createBackupArchive([{ name, data: Buffer.alloc(0) }, { name, data: Buffer.from('replacement') }]);
    await withArchive(bytes, async ({ archivePath, stage }) => {
      await rejectsWithoutStaging(archivePath, stage, {}, /备份归档包含重复文件/);
    });
  }
});

test('expanded-byte failure closes an active large output before removing all staging files', async () => {
  const data = Buffer.alloc(1536 * 1024, 7);
  const bytes = await archive.createBackupArchive([{ name: 'small', data: Buffer.from('ok') }, { name: 'large.mp4', data }]);
  await withArchive(bytes, async ({ root, archivePath, stage }) => {
    // Payload sizes fit; tar headers/padding cross this budget on a later chunk
    // while the second output is still open. This also exercises Windows cleanup.
    await rejectsWithoutStaging(archivePath, stage, { maxExpandedBytes: data.length + 1536 }, /展开字节数超过/);
    assert.deepEqual(await readdir(root), ['archive.gz']);
  });
});

test('disk extraction counts trailing decompressed data even after the tar terminator', async () => {
  const valid = gunzipSync(await archive.createBackupArchive([{ name: 'a', data: Buffer.from('ok') }]));
  await withArchive(gzipSync(Buffer.concat([valid, Buffer.alloc(3 * 1024 * 1024)])), async ({ archivePath, stage }) => {
    await rejectsWithoutStaging(archivePath, stage, { maxExpandedBytes: 2 * 1024 * 1024 }, /展开字节数超过/);
  });
});

test('disk extraction rejects oversized declared entries before writing their content', async () => {
  const tar = gunzipSync(await archive.createBackupArchive([{ name: 'large.mp4', data: Buffer.alloc(0) }]));
  // A valid ustar size above 4 GiB remains allowed by the default size policy;
  // the missing content must fail as truncation, not as an artificial media cap.
  const declaredSize = 5 * 1024 ** 3;
  tar.write(declaredSize.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii');
  tar.fill(0x20, 148, 156);
  const checksum = tar.subarray(0, 512).reduce((sum, byte) => sum + byte, 0);
  tar.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  await withArchive(gzipSync(tar), async ({ archivePath, stage }) => {
    await rejectsWithoutStaging(archivePath, stage, { maxEntryBytes: 1024 }, /单条目字节数超过上限/);
    await rejectsWithoutStaging(archivePath, stage, { maxExpandedBytes: 4 * 1024 ** 3 }, /展开字节数超过上限/);
    await rejectsWithoutStaging(archivePath, stage, {}, /备份归档内容不完整/);
  });
});

test('disk extraction cleans staging for truncated gzip and missing input errors', async () => {
  const bytes = await archive.createBackupArchive([{ name: 'a', data: Buffer.alloc(2 * 1024 * 1024, 4) }]);
  await withArchive(bytes.subarray(0, bytes.length - 8), async ({ archivePath, stage, root }) => {
    await rejectsWithoutStaging(archivePath, stage, {}, /unexpected end/i);
    await assert.rejects(archive.extractBackupArchiveFile(join(root, 'missing.gz'), stage), { code: 'ENOENT' });
    await assert.rejects(stat(stage), { code: 'ENOENT' });
  });
});

test('disk extraction validates options before creating staging', async () => {
  await withArchive(await archive.createBackupArchive([]), async ({ archivePath, stage }) => {
    for (const key of ['maxExpandedBytes', 'maxEntries', 'maxEntryBytes']) {
      for (const value of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, undefined]) {
        await rejectsWithoutStaging(archivePath, stage, { [key]: value }, /解析限额无效/);
      }
    }
  });
});

test('disk extraction rejects truncated tar and nonzero terminator tails and removes staging', async () => {
  const tar = gunzipSync(await archive.createBackupArchive([{ name: 'a', data: Buffer.from('ok') }]));
  for (const length of [0, 1, 511, 512, 513, 514, 1023, 1024, 1535, 1536, 2047]) {
    await withArchive(gzipSync(tar.subarray(0, length)), async ({ archivePath, stage }) => {
      await rejectsWithoutStaging(archivePath, stage, {}, /备份归档内容不完整/);
    });
  }
  for (const offset of [1536, 2047, 2048, 2 * 1024 * 1024]) {
    const invalid = Buffer.alloc(Math.max(tar.length, offset + 1));
    tar.copy(invalid);
    invalid[offset] = 1;
    await withArchive(gzipSync(invalid), async ({ archivePath, stage }) => {
      await rejectsWithoutStaging(archivePath, stage, {}, /备份归档内容无效/);
    });
  }
  await withArchive(gzipSync(Buffer.concat([tar, Buffer.alloc(17)])), async ({ archivePath, stage }) => {
    assert.equal((await archive.extractBackupArchiveFile(archivePath, stage))[0].size, 2);
  });
});

for (const mode of ['return', 'throw', 'pipeline failure']) {
  test(`archive generator settles after downstream ${mode} under backpressure`, { timeout: 10000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), 'sanmao-backup-cancel-'));
    let timer;
    let input;
    let iterator;
    try {
      const { randomBytes } = await import('node:crypto');
      const filePath = join(root, 'source.bin');
      const data = randomBytes(8 * 1024 * 1024);
      await writeFile(filePath, data);
      iterator = archive.createBackupArchiveStream([{ name: 'source.bin', filePath, size: data.length }]);
      const failure = new Error('downstream failed');
      let operation;
      if (mode === 'pipeline failure') {
        input = Readable.from(iterator);
        const output = new Writable({ write(_chunk, _encoding, callback) { callback(failure); } });
        operation = assert.rejects(pipeline(input, output), (error) => error === failure);
      } else {
        assert.equal((await iterator.next()).done, false);
        // Let gzip fill its readable buffer and block the writer on drain.
        await new Promise((resolve) => setTimeout(resolve, 50));
        operation = mode === 'return' ? iterator.return() : assert.rejects(iterator.throw(failure), (error) => error === failure);
      }
      await Promise.race([operation, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('archive cancellation did not settle')), 2000);
      })]);
      if (input) assert.equal(input.destroyed, true);
    } finally {
      clearTimeout(timer);
      input?.destroy();
      await rm(root, { recursive: true, force: true });
    }
  });
}

test('archive cancellation closes an idle file input before settling', async (t) => {
  const { default: fs } = await import('node:fs');
  const { syncBuiltinESMExports } = await import('node:module');
  const root = await mkdtemp(join(tmpdir(), 'sanmao-backup-idle-'));
  const input = new Readable({ read() {} });
  const readMock = t.mock.method(fs, 'createReadStream', () => input);
  syncBuiltinESMExports();
  let timer;
  let completion;
  try {
    const iterator = archive.createBackupArchiveStream([{ name: 'idle', filePath: join(root, 'input'), size: 1 }]);
    assert.equal((await iterator.next()).done, false);
    completion = iterator.return();
    await Promise.race([completion, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('idle file input did not close')), 2000);
    })]);
    assert.equal(input.destroyed, true);
    assert.equal(input.closed, true);
  } finally {
    clearTimeout(timer);
    input.destroy();
    await completion?.catch(() => undefined);
    readMock.mock.restore();
    syncBuiltinESMExports();
    await rm(root, { recursive: true, force: true });
  }
});
