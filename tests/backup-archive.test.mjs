import { gunzipSync, gzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const sourceUrl = new URL('../lib/backup-archive.ts', import.meta.url);
const source = await readFile(sourceUrl, 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  fileName: sourceUrl.pathname,
}).outputText;
const archive = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('备份归档保留超过 100 字节的长路径', async () => {
  const longName = 'skills/' + 'skill-id-0123456789abcdef'.repeat(2) + '/references/' + '资料'.repeat(10) + '/说明文档-v1.md';
  const entries = [
    { name: 'manifest.json', data: Buffer.from('{"version":2}', 'utf8') },
    { name: longName, data: Buffer.from('# 技能正文', 'utf8') },
  ];
  assert.ok(Buffer.byteLength(longName, 'utf8') > 100);
  const restored = archive.extractBackupArchive(await archive.createBackupArchive(entries));
  assert.deepEqual(restored.map((entry) => entry.name), entries.map((entry) => entry.name));
  assert.deepEqual(restored[1].data, entries[1].data);
});

test('短路径不写 prefix 字段并保持二进制内容', async () => {
  const data = Buffer.from([0, 1, 2, 254, 255]);
  const created = await archive.createBackupArchive([{ name: 'images/a.png', data }, { name: 'server/state.json', data: Buffer.from('{}', 'utf8') }]);
  assert.equal(gunzipSync(created).subarray(345, 500).every((byte) => byte === 0), true);
  assert.deepEqual(archive.extractBackupArchive(created)[0].data, data);
});

test('无法拆分的超长文件名直接报错而不是被截断', async () => {
  await assert.rejects(archive.createBackupArchive([{ name: 'x'.repeat(120), data: Buffer.alloc(1) }]), /备份文件名过长/);
});

test('拒绝路径穿越但允许文件名中出现连续点', async () => {
  const created = await archive.createBackupArchive([{ name: 'images/v1..2.png', data: Buffer.from('x') }]);
  assert.equal(archive.extractBackupArchive(created)[0].name, 'images/v1..2.png');
  await assert.rejects(archive.createBackupArchive([{ name: 'images/../secret.png', data: Buffer.alloc(1) }]), /备份文件名无效/);
});

test('去掉逐条复制后归档仍按 512 字节对齐填充', async () => {
  const data = Buffer.alloc(600, 7);
  const tar = gunzipSync(await archive.createBackupArchive([{ name: 'a.bin', data }]));
  // 头部 512 + 数据 600 补齐到 1024 + 结尾两块 1024
  assert.equal(tar.length, 2560);
  assert.deepEqual(tar.subarray(512, 1112), data);
  assert.equal(tar.subarray(1112, 1536).every((byte) => byte === 0), true);
  assert.equal(tar.subarray(1536, 2560).every((byte) => byte === 0), true);

  const aligned = gunzipSync(await archive.createBackupArchive([{ name: 'b.bin', data: Buffer.alloc(512, 3) }]));
  assert.equal(aligned.length, 2048);
  assert.equal(aligned.subarray(1024, 2048).every((byte) => byte === 0), true);
});

test('导出预算在超限的那一刻就停下，并给出恢复上限', () => {
  const budget = archive.createArchiveBudget(1024, '4GB');
  budget.add(600, 'images/a.png');
  // 负数不能把已占用抹掉
  budget.add(-9999, 'ignored');
  assert.equal(budget.used(), 600);
  budget.add(424, 'videos/b.mp4');
  assert.equal(budget.used(), 1024);
  assert.throws(() => budget.add(1, 'videos/c.mp4'), /备份体积超过恢复上限 4GB（已到 videos\/c\.mp4）/);
  assert.equal(budget.used(), 1025);
});

test('流式归档解析与兼容解析保持相同条目', async () => {
  const entries = [
    { name: 'manifest.json', data: Buffer.from('{"schemaVersion":1}', 'utf8') },
    { name: 'videos/large.bin', data: Buffer.alloc(2 * 1024 * 1024 + 17, 7) },
  ];
  const created = await archive.createBackupArchive(entries);
  const streamed = await archive.extractBackupArchiveStreaming(created);
  const legacy = archive.extractBackupArchive(created);
  assert.deepEqual(streamed.map((entry) => entry.name), legacy.map((entry) => entry.name));
  assert.deepEqual(streamed[1].data, legacy[1].data);
});

const bufferExtractors = [
  ['同步', archive.extractBackupArchive],
  ['流式', archive.extractBackupArchiveStreaming],
];

test('默认解析限额兼容大媒体且不可被全局修改', () => {
  assert.deepEqual(archive.DEFAULT_BACKUP_ARCHIVE_EXTRACTION_LIMITS, {
    maxExpandedBytes: 16 * 1024 ** 3,
    maxEntries: 100_000,
    maxEntryBytes: 8 * 1024 ** 3 - 1,
  });
  assert.equal(Object.isFrozen(archive.DEFAULT_BACKUP_ARCHIVE_EXTRACTION_LIMITS), true);
});

for (const [label, extract] of bufferExtractors) {
  test(`${label}解析拒绝重复文件名（含长路径及空文件）`, async () => {
    for (const name of ['manifest.json', 'skills/' + 'nested/'.repeat(20) + 'empty.md']) {
      const created = await archive.createBackupArchive([
        { name, data: Buffer.alloc(0) },
        { name, data: Buffer.from('replacement') },
      ]);
      await assert.rejects(async () => extract(created), /备份归档包含重复文件/);
    }
  });

  test(`${label}解析在限额边界成功，分别拒绝单条目、条目数与展开量超限`, async () => {
    const entries = [{ name: 'a', data: Buffer.from('1234') }, { name: 'b', data: Buffer.alloc(0) }];
    const created = await archive.createBackupArchive(entries);
    const expandedBytes = gunzipSync(created).length;
    assert.deepEqual(await extract(created, { maxExpandedBytes: expandedBytes, maxEntries: 2, maxEntryBytes: 4 }), entries);
    await assert.rejects(async () => extract(created, { maxEntryBytes: 3 }), /单条目字节数超过上限 3/);
    await assert.rejects(async () => extract(created, { maxEntries: 1 }), /条目数量超过上限 1/);
    await assert.rejects(async () => extract(created, { maxExpandedBytes: expandedBytes - 1 }), /展开字节数超过/);
    // Each override is per-call; an earlier rejection cannot change defaults.
    assert.deepEqual(await extract(created), entries);
  });

  test(`${label}解析将终止块之后的高压缩比数据计入展开预算`, async () => {
    const valid = gunzipSync(await archive.createBackupArchive([{ name: 'a', data: Buffer.from('ok') }]));
    const bomb = gzipSync(Buffer.concat([valid, Buffer.alloc(3 * 1024 * 1024)]));
    await assert.rejects(async () => extract(bomb, { maxExpandedBytes: 2 * 1024 * 1024 }), /展开字节数超过/);
    assert.equal((await extract(bomb, { maxExpandedBytes: valid.length + 3 * 1024 * 1024 }))[0].data.toString(), 'ok');
  });

  test(`${label}解析拒绝无效限额`, async () => {
    const created = await archive.createBackupArchive([]);
    for (const key of ['maxExpandedBytes', 'maxEntries', 'maxEntryBytes']) {
      for (const value of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, undefined]) {
        await assert.rejects(async () => extract(created, { [key]: value }), /解析限额无效/);
      }
    }
  });
}

for (const [label, extract] of bufferExtractors) {
  test(`${label} rejects truncated tar headers, content, padding and incomplete terminators`, async () => {
    const tar = gunzipSync(await archive.createBackupArchive([{ name: 'a', data: Buffer.from('ok') }]));
    for (const length of [0, 1, 511, 512, 513, 514, 1023, 1024, 1535, 1536, 2047]) {
      await assert.rejects(async () => extract(gzipSync(tar.subarray(0, length))), /备份归档内容不完整/, `tar length ${length}`);
    }
    const empty = gunzipSync(await archive.createBackupArchive([]));
    for (const length of [0, 511, 512, 1023]) {
      await assert.rejects(async () => extract(gzipSync(empty.subarray(0, length))), /备份归档内容不完整/);
    }
    assert.deepEqual(await extract(gzipSync(empty)), []);
  });

  test(`${label} rejects nonzero data after either terminator block including later gzip chunks`, async () => {
    const tar = gunzipSync(await archive.createBackupArchive([{ name: 'a', data: Buffer.from('ok') }]));
    for (const offset of [1536, 2047, 2048, 2 * 1024 * 1024]) {
      const invalid = Buffer.alloc(Math.max(tar.length, offset + 1));
      tar.copy(invalid);
      invalid[offset] = 1;
      await assert.rejects(async () => extract(gzipSync(invalid)), /备份归档内容无效/, `nonzero offset ${offset}`);
    }
    assert.equal((await extract(gzipSync(Buffer.concat([tar, Buffer.alloc(17)]))))[0].data.toString(), 'ok');
  });
}
