import { mkdir, mkdtemp, readFile, rm, access, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';
import { constants } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';

const execFileAsync = promisify(execFile);

function readCentralDirectory(buffer) {
  let endOffset = -1;
  for (let offset = buffer.length - 22; offset >= 0; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      endOffset = offset;
      break;
    }
  }
  assert.notEqual(endOffset, -1, 'ZIP 应包含结束目录记录');

  const count = buffer.readUInt16LE(endOffset + 10);
  const directoryOffset = buffer.readUInt32LE(endOffset + 16);
  const entries = [];
  let offset = directoryOffset;
  for (let index = 0; index < count; index += 1) {
    assert.equal(buffer.readUInt32LE(offset), 0x02014b50, 'ZIP 中央目录条目格式有效');
    const flags = buffer.readUInt16LE(offset + 8);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const nameBytes = buffer.subarray(offset + 46, offset + 46 + nameLength);
    entries.push({ name: nameBytes.toString('utf8'), nameBytes, flags });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

test('发布 ZIP 允许无共享 Worker 并保留空地址配置', async () => {
  const temporaryDirectory = await mkdtemp(join(resolve('.data'), 'release-zip-test-'));
  const output = join(temporaryDirectory, 'release.zip');
  try {
    // HEAD^ can already contain a configured relay. Exercise a real empty-config Git tree independently of history.
    const cwd = temporaryDirectory;
    await execFileAsync('git', ['init', '--quiet'], { cwd });
    await mkdir(join(cwd, 'relay'));
    await writeFile(join(cwd, 'relay/default-config.json'), JSON.stringify({ defaultMediaRelayUrl: '' }));
    await writeFile(join(cwd, 'package.json'), JSON.stringify({ version: '1.0.0' }));
    await mkdir(join(cwd, 'scripts'));
    await writeFile(join(cwd, 'scripts/update-required-files.json'), JSON.stringify({ format: 'sanmao-update-required-files', files: ['package.json'] }));
    await writeFile(join(cwd, 'update.json'), '{}');
    await mkdir(join(cwd, 'nested-workspace'));
    await writeFile(join(cwd, '.gitattributes'), 'nested-workspace/** export-ignore\n');
    await writeFile(join(cwd, 'nested-workspace/private-preview.png'), 'excluded fixture');
    await execFileAsync('git', ['add', '--force', '.gitattributes', 'nested-workspace/private-preview.png', 'relay/default-config.json', 'package.json', 'scripts/update-required-files.json', 'update.json'], { cwd });
    const { stdout } = await execFileAsync('git', ['write-tree'], { cwd });
    await execFileAsync(process.execPath, [
      resolve('scripts/build-release-zip.mjs'), '--ref', stdout.trim(), '--output', output,
    ], { cwd });
    await access(output, constants.F_OK);
    const entries = unzipSync(await readFile(output));
    const relayConfig = JSON.parse(new TextDecoder().decode(entries['relay/default-config.json']));
    assert.equal(relayConfig.defaultMediaRelayUrl, '');
    assert.ok(entries['package.json'], 'the archive contains the application version');
    assert.equal(entries['nested-workspace/private-preview.png'], undefined, 'export-ignore files stay out of the release archive');
    assert.equal(entries['update.json'], undefined, 'the archive cannot embed its own SHA-256');
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test('发布 ZIP 校验启动所需文件并为中文文件名设置 UTF-8 标志', async () => {
  const temporaryDirectory = await mkdtemp(join(resolve('.data'), 'release-zip-test-'));
  const output = join(temporaryDirectory, 'release.zip');
  try {
    const cwd = temporaryDirectory;
    await execFileAsync('git', ['init', '--quiet'], { cwd });
    await mkdir(join(cwd, 'relay'));
    await mkdir(join(cwd, 'scripts'));
    await writeFile(join(cwd, 'relay/default-config.json'), JSON.stringify({ defaultMediaRelayUrl: '' }));
    await writeFile(join(cwd, 'package.json'), JSON.stringify({ version: '1.0.0' }));
    await writeFile(join(cwd, '启动说明.txt'), 'ready');
    await writeFile(join(cwd, 'scripts/update-required-files.json'), JSON.stringify({
      format: 'sanmao-update-required-files',
      files: ['package.json', '启动说明.txt'],
    }));
    await execFileAsync('git', ['add', '--force', 'relay/default-config.json', 'package.json', '启动说明.txt', 'scripts/update-required-files.json'], { cwd });
    const { stdout } = await execFileAsync('git', ['write-tree'], { cwd });
    await execFileAsync(process.execPath, [
      resolve('scripts/build-release-zip.mjs'), '--ref', stdout.trim(), '--output', output,
    ], { cwd });

    const entries = readCentralDirectory(await readFile(output));
    const nonAsciiEntries = entries.filter((entry) => entry.nameBytes.some((byte) => byte >= 0x80));
    assert.ok(nonAsciiEntries.length > 0, '发布包应包含当前项目的中文文件名');
    assert.ok(nonAsciiEntries.every((entry) => (entry.flags & 0x0800) !== 0));
    assert.ok(entries.some((entry) => entry.name === 'scripts/update-required-files.json'));
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});
