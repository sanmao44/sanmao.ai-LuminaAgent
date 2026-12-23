import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { zipSync } from 'fflate';
import { gzipSync } from 'node:zlib';
import { buildMcpCatalogArchiveInstallerModule, buildMcpModule } from './tools-build.mjs';

const mcp = await buildMcpModule();
const archiveInstaller = await buildMcpCatalogArchiveInstallerModule();

async function withDataDir(run) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-mcp-catalog-'));
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** 造出「已经装好」的假安装目录：真正被检查的只有 bin 文件在不在。 */
async function fakeInstall(dataDir, id = 'playwright') {
  const bin = path.join(dataDir, 'mcp', id, 'node_modules', '@playwright', 'mcp', 'cli.js');
  await mkdir(path.dirname(bin), { recursive: true });
  await writeFile(bin, '// fake\n');
  return bin;
}

function tarArchive(entries) {
  const blocks = [];
  for (const entry of entries) {
    const content = Buffer.from(entry.content || '');
    const header = Buffer.alloc(512);
    header.write(entry.name, 0, 100, 'utf8');
    const octal = (offset, length, value) => header.write(String(value.toString(8).padStart(length - 1, '0') + '\0'), offset, length, 'ascii');
    octal(100, 8, entry.mode ?? 0o644);
    octal(108, 8, 0);
    octal(116, 8, 0);
    octal(124, 12, content.length);
    octal(136, 12, 0);
    header.fill(0x20, 148, 156);
    header[156] = (entry.type ?? '0').charCodeAt(0);
    header.write('ustar\0', 257, 6, 'ascii');
    header.write('00', 263, 2, 'ascii');
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
    blocks.push(header, content, Buffer.alloc((512 - (content.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

test('目录里只有写死的条目，版本固定不用 latest', () => {
  const ids = mcp.MCP_CATALOG_ENTRIES.map((entry) => entry.id);
  assert.deepEqual(ids, ['windows-mcp', 'computer-use', 'playwright', 'filesystem', 'github', 'context7', 'deepwiki']);
  for (const entry of mcp.MCP_CATALOG_ENTRIES) {
    assert.ok(entry.name.length > 0, '面板要有中文名');
    assert.ok(entry.publisher.length > 0, '要写清楚是谁维护的');
    assert.match(entry.homepage, /^https:\/\//, '要能点回上游项目');
    assert.ok(entry.permissions.length > 0, '每个条目都要声明权限');
    assert.ok(entry.capabilities.length > 0, '面板要有一句话能力摘要');
    if (entry.transport === 'stdio') {
    if (entry.installMode === 'optional-npm' || entry.installMode === 'optional-uv') {
      assert.match(entry.pkg, /^@?[a-z0-9-]+(\/[a-z0-9-]+)?$/);
    }
      assert.match(entry.version, /^\d+\.\d+\.\d+(\.\d+)?$/, '版本必须写死，不能是 latest 或 ^ 范围');
      assert.ok(entry.installNote.length > 4, '要提前告诉用户安装要等多久');
    } else {
      assert.match(entry.url, /^https:\/\//, '远端条目必须是 https');
      assert.equal(entry.pkg, undefined, '远端条目不下载任何东西');
      assert.equal(entry.installMode, 'remote');
    }
  }
  // 远端凭据只描述写法，值永远不写进代码。
  const github = mcp.findCatalogEntry('github');
  assert.equal(github.auth.headerName, 'Authorization');
  assert.equal(github.auth.headerPrefix, 'Bearer ');
  assert.equal(github.setup.requiresAuth, true);
  assert.equal(github.defaultReadOnly, true, 'GitHub 第一版默认只读');
  assert.ok(mcp.findCatalogEntry('context7').auth.optional, 'Context7 允许匿名连接');
  assert.deepEqual(mcp.findCatalogEntry('deepwiki').readOnlyTools, ['ask_wiki_question', 'read_wiki_contents', 'read_wiki_structure']);
  assert.equal(mcp.findCatalogEntry('deepwiki').url, 'https://mcp.deepwiki.com/mcp');
});

test('Windows 桌面目录项固定 FlaUI 版本、平台资产和安全白名单', async () => {
  const entry = mcp.findCatalogEntry('windows-mcp');
  assert.equal(entry.installMode, 'optional-archive');
  assert.equal(entry.publisher, 'FlaUI-MCP');
  assert.equal(entry.version, '0.2.1');
  assert.equal(entry.archive.assets.x64.size, 67_720_045);
  assert.equal(entry.archive.assets.arm64.size, 63_169_089);
  assert.equal(entry.archive.assets.x64.sha256, 'f0936ebec75772064d52492d07b774dee9c8a9e19bef55324888e30976a67ff5');
  assert.equal(entry.archive.assets.arm64.sha256, 'a148ab0d3ddfc0c44bd5075e4a264171279a6df4ec235c9f6dcdaef742c999fc');
  assert.deepEqual(entry.platforms, ['win32']);
  assert.equal(entry.defaultReadOnly, true);
  assert.ok(entry.allowedTools.includes('windows_snapshot'));
  assert.ok(entry.allowedTools.includes('windows_click'));
  assert.ok(entry.allowedTools.includes('windows_fill'));
  assert.ok(!entry.allowedTools.includes('windows_send_keys'));
  assert.ok(!entry.allowedTools.includes('windows_batch'));
  assert.ok(!entry.allowedTools.includes('PowerShell'));
  assert.ok(!entry.allowedTools.includes('Registry'));
  assert.equal(mcp.catalogEntryAvailable(entry, 'linux'), false);
  assert.equal(mcp.catalogEntryAvailable(entry, 'win32', 'x64'), true);
  assert.equal(mcp.catalogEntryAvailable(entry, 'win32', 'arm64'), true);
  assert.equal(mcp.catalogEntryAvailable(entry, 'win32', 'ia32'), false);
  await withDataDir(async (dataDir) => {
    const server = mcp.catalogServerConfig(entry, { dataDir, enabled: true });
    assert.equal(server.transport, 'stdio');
    assert.equal(server.command, path.join(dataDir, 'mcp', 'windows-mcp', 'runtime-0.2.1', 'FlaUI.Mcp.exe'));
    assert.deepEqual(server.args, []);
    assert.equal(server.cwd, mcp.resolveCatalogWorkspace('windows-mcp', { dataDir }));
    const definitions = mcp.mcpToolDefinitions(server, [
      { name: 'windows_screenshot' },
      { name: 'windows_click', annotations: { readOnlyHint: false } },
      { name: 'PowerShell', annotations: { readOnlyHint: false } },
    ]);
    assert.deepEqual(definitions.map((tool) => tool.mcp.toolName), ['windows_screenshot']);
    assert.equal(Boolean(definitions[0].blocked), false, 'catalog read-only tools remain usable without write access even if upstream omits readOnlyHint');
    assert.deepEqual(definitions[0].permissions, ['network']);
    const writable = { ...server, allowWrite: true };
    const writableDefinitions = mcp.mcpToolDefinitions(writable, [
      { name: 'windows_screenshot' },
      { name: 'windows_click', annotations: { readOnlyHint: false } },
      { name: 'windows_fill', annotations: { readOnlyHint: false } },
      { name: 'PowerShell', annotations: { readOnlyHint: false } },
      { name: 'Registry', annotations: { readOnlyHint: false } },
    ]);
    assert.deepEqual(writableDefinitions.map((tool) => tool.mcp.toolName), ['windows_screenshot', 'windows_click', 'windows_fill']);
  });
});

test('Linux Computer Use desktop catalog exposes isolated read and write tools', async () => {
  const entry = mcp.findCatalogEntry('computer-use');
  assert.equal(entry.installMode, 'optional-archive');
  assert.equal(entry.stdioAdapter, 'computer-use-desktop');
  assert.equal(entry.version, '1.0.1');
  assert.deepEqual(entry.platforms, ['linux', 'darwin']);
  assert.equal(entry.archive.assets.x64.format, 'tar.gz');
  assert.equal(mcp.catalogEntryAvailable(entry, 'linux', 'x64'), true);
  assert.equal(mcp.catalogEntryAvailable(entry, 'linux', 'arm64'), false);
  assert.equal(mcp.catalogEntryAvailable(entry, 'darwin', 'x64'), false);
  assert.deepEqual(entry.readOnlyTools, ['desktop_ax_observe', 'desktop_gui_observe']);
  assert.deepEqual(entry.allowedTools, [
    'desktop_ax_observe', 'desktop_ax_act', 'desktop_gui_observe', 'desktop_gui_act',
  ]);

  await withDataDir(async (dataDir) => {
    const server = mcp.catalogServerConfig(entry, { dataDir, enabled: true, allowWrite: false });
    assert.equal(server.command, process.execPath);
    assert.equal(server.args[0], path.join(process.cwd(), 'lib', 'mcp', 'computer-use-mcp-bridge.mjs'));
    assert.equal(server.args[1], path.join(dataDir, 'mcp', 'computer-use', 'runtime-1.0.1', 'computer-use'));
    assert.deepEqual(server.args.slice(2), ['mcp']);
    const tools = [
      { name: 'desktop_ax_observe', annotations: { readOnlyHint: true }, inputSchema: { type: 'object', properties: {} } },
      { name: 'desktop_ax_act', annotations: { readOnlyHint: false }, inputSchema: { type: 'object', properties: {} } },
      { name: 'desktop_gui_observe', annotations: { readOnlyHint: true }, inputSchema: { type: 'object', properties: {} } },
      { name: 'desktop_gui_act', annotations: { readOnlyHint: false }, inputSchema: { type: 'object', properties: {} } },
    ];
    assert.deepEqual(mcp.mcpToolDefinitions(server, tools).map((tool) => tool.mcp.toolName), [
      'desktop_ax_observe', 'desktop_gui_observe',
    ]);
    const writable = mcp.catalogServerConfig(entry, { dataDir, enabled: true, allowWrite: true });
    assert.deepEqual(mcp.mcpToolDefinitions(writable, tools).map((tool) => tool.mcp.toolName), entry.allowedTools);
  });
});

test('macOS desktop runtime selects the packaged native provider for each supported architecture', async () => {
  const entry = mcp.findCatalogEntry('computer-use');
  await withDataDir(async (runtimeDir) => {
    for (const architecture of ['x64', 'arm64']) {
      const architectureRoot = path.join(runtimeDir, architecture);
      const providerRoot = path.join(architectureRoot, 'ComputerUseProvider.app', 'Contents');
      await mkdir(path.join(providerRoot, 'MacOS'), { recursive: true });
      await mkdir(path.join(providerRoot, 'Frameworks'), { recursive: true });
      await writeFile(path.join(architectureRoot, 'computer-use'), 'fake HCU binary');
      await writeFile(path.join(providerRoot, 'MacOS', 'computer-use-macos-provider'), 'fake provider app');
      await writeFile(path.join(providerRoot, 'Frameworks', 'libComputerUseProviderKit.dylib'), 'fake provider library');
      await writeFile(path.join(providerRoot, 'Info.plist'), 'fake provider plist');
    }

    assert.equal(mcp.catalogEntryAvailable(entry, 'darwin', 'x64', { bundledRuntimeDir: runtimeDir }), true);
    assert.equal(mcp.catalogEntryAvailable(entry, 'darwin', 'arm64', { bundledRuntimeDir: runtimeDir }), true);
    assert.equal(mcp.catalogEntryAvailable(entry, 'darwin', 'ia32', { bundledRuntimeDir: runtimeDir }), false);
    assert.equal(mcp.catalogEntryAvailable(entry, 'darwin', 'x64'), false, 'a missing app bundle must not appear ready');
    assert.equal(mcp.isCatalogInstalled(entry, { platform: 'darwin', architecture: 'x64', bundledRuntimeDir: runtimeDir }), true);

    const server = mcp.catalogServerConfig(entry, {
      platform: 'darwin', architecture: 'arm64', bundledRuntimeDir: runtimeDir, enabled: true,
    });
    assert.equal(server.args[1], path.join(runtimeDir, 'arm64', 'computer-use'));
    assert.equal(server.cwd, mcp.resolveCatalogWorkspace('computer-use'));
  });
});

test('Linux tar.gz runtime install accepts regular directories, preserves executable mode, and rejects traversal and links', async () => {
  const entry = mcp.findCatalogEntry('computer-use');
  const directoryArchive = tarArchive([
    { name: 'docs/', type: '5', mode: 0o755 },
    { name: 'computer-use', content: 'fake executable', mode: 0o755 },
    { name: 'docs/README.txt', content: 'runtime docs', mode: 0o644 },
  ]);
  const assetFor = (bytes) => ({
    url: 'https://example.test/computer-use.tar.gz', size: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'), executable: 'computer-use', format: 'tar.gz',
  });
  await withDataDir(async (dataDir) => {
    const asset = assetFor(directoryArchive);
    const target = { ...entry, archive: { assets: { [process.arch]: asset } } };
    await archiveInstaller.installCatalogArchive(target, { dataDir }, {
      fetchBytes: async (_url, request) => ({
        url: asset.url,
        data: directoryArchive.subarray(request.range.start, request.range.end + 1),
        rangeTotalBytes: directoryArchive.byteLength,
      }),
    });
    const runtimeRoot = path.join(dataDir, 'mcp', 'computer-use', 'runtime-1.0.1');
    assert.equal(await readFile(path.join(runtimeRoot, 'computer-use'), 'utf8'), 'fake executable');
    assert.equal(await readFile(path.join(runtimeRoot, 'docs', 'README.txt'), 'utf8'), 'runtime docs');
    if (process.platform !== 'win32') assert.equal((await stat(path.join(runtimeRoot, 'computer-use'))).mode & 0o111, 0o111);
    assert.equal(mcp.isCatalogInstalled(target, { dataDir }), true);
  });

  for (const malicious of [
    tarArchive([{ name: '../escape', content: 'outside', mode: 0o644 }]),
    tarArchive([{ name: 'computer-use', type: '2', content: 'target', mode: 0o777 }]),
  ]) {
    await withDataDir(async (dataDir) => {
      const asset = assetFor(malicious);
      const target = { ...entry, archive: { assets: { [process.arch]: asset } } };
      await assert.rejects(() => archiveInstaller.installCatalogArchive(target, { dataDir }, {
        fetchBytes: async (_url, request) => ({
          url: asset.url,
          data: malicious.subarray(request.range.start, request.range.end + 1),
          rangeTotalBytes: malicious.byteLength,
        }),
      }), /越界|链接或特殊文件/);
    });
  }
});

test('FlaUI 运行包支持断点续传、SHA 校验和暂存安装', async () => {
  const chunkSize = 4 * 1024 * 1024;
  const bytes = Buffer.from(zipSync({
    'FlaUI.Mcp.exe': new Uint8Array([77, 90, 1, 2]),
    'runtime.dll': randomBytes(chunkSize + 128),
  }, { level: 0 }));
  const asset = {
    url: 'https://example.test/FlaUI.zip',
    size: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    executable: 'FlaUI.Mcp.exe',
  };
  const entry = { ...mcp.findCatalogEntry('windows-mcp'), archive: { assets: { x64: asset } } };
  await withDataDir(async (dataDir) => {
    const progress = [];
    const options = { dataDir, onProgress: (received, total) => progress.push([received, total]) };
    const partPath = path.join(dataDir, 'mcp', 'windows-mcp', '.runtime-0.2.1.zip.part');
    await assert.rejects(() => archiveInstaller.installCatalogArchive(entry, options, {
      fetchBytes: async (_url, request) => {
        if (request.range.start >= chunkSize) throw new Error('simulated connection reset');
        return { url: 'https://example.test/FlaUI.zip', data: bytes.subarray(request.range.start, request.range.end + 1), rangeTotalBytes: bytes.byteLength };
      },
    }), /simulated connection reset/);
    assert.equal((await stat(partPath)).size, chunkSize, 'a failed later chunk keeps complete earlier chunks');

    const resumedRanges = [];
    await archiveInstaller.installCatalogArchive(entry, options, {
      fetchBytes: async (_url, request) => {
        resumedRanges.push(request.range.start);
        return { url: 'https://example.test/FlaUI.zip', data: bytes.subarray(request.range.start, request.range.end + 1), rangeTotalBytes: bytes.byteLength };
      },
    });
    assert.ok(resumedRanges.includes(chunkSize), 'retry resumes at the first missing chunk');
    const installRoot = path.join(dataDir, 'mcp', 'windows-mcp', 'runtime-0.2.1');
    assert.deepEqual([...await readFile(path.join(installRoot, asset.executable))], [77, 90, 1, 2]);
    assert.deepEqual(JSON.parse(await readFile(path.join(installRoot, '.sanmao-install.json'), 'utf8')), { version: '0.2.1', sha256: asset.sha256 });
    assert.ok(progress.length >= 2);
    assert.equal(mcp.isCatalogInstalled(entry, { dataDir }), true);
  });
});

test('FlaUI 运行包替换已有目录时保留可回滚提交', async () => {
  const makeArchive = (marker) => Buffer.from(zipSync({
    'FlaUI.Mcp.exe': new Uint8Array([77, 90, marker, 2]),
    'runtime.dll': new Uint8Array([marker, 9, 8, 7]),
  }, { level: 0 }));
  const makeEntry = (bytes) => ({
    ...mcp.findCatalogEntry('windows-mcp'),
    archive: {
      assets: {
        x64: {
          url: 'https://example.test/FlaUI.zip',
          size: bytes.byteLength,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          executable: 'FlaUI.Mcp.exe',
        },
      },
    },
  });
  await withDataDir(async (dataDir) => {
    const first = makeArchive(1);
    const second = makeArchive(2);
    await archiveInstaller.installCatalogArchive(makeEntry(first), { dataDir }, {
      fetchBytes: async (_url, request) => ({
        url: 'https://example.test/FlaUI.zip',
        data: first.subarray(request.range.start, request.range.end + 1),
        rangeTotalBytes: first.byteLength,
      }),
    });
    await archiveInstaller.installCatalogArchive(makeEntry(second), { dataDir }, {
      fetchBytes: async (_url, request) => ({
        url: 'https://example.test/FlaUI.zip',
        data: second.subarray(request.range.start, request.range.end + 1),
        rangeTotalBytes: second.byteLength,
      }),
    });
    const installRoot = path.join(dataDir, 'mcp', 'windows-mcp', 'runtime-0.2.1');
    assert.deepEqual([...await readFile(path.join(installRoot, 'FlaUI.Mcp.exe'))], [77, 90, 2, 2]);
    assert.equal(mcp.isCatalogInstalled(makeEntry(second), { dataDir }), true);
  });
});

test('Windows 运行包提交遇到瞬时 EPERM 会退避重试', async () => {
  const bytes = Buffer.from(zipSync({ 'FlaUI.Mcp.exe': new Uint8Array([77, 90, 3, 2]) }, { level: 0 }));
  const entry = {
    ...mcp.findCatalogEntry('windows-mcp'),
    archive: {
      assets: {
        x64: {
          url: 'https://example.test/FlaUI.zip',
          size: bytes.byteLength,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          executable: 'FlaUI.Mcp.exe',
        },
      },
    },
  };
  await withDataDir(async (dataDir) => {
    let renameAttempts = 0;
    await archiveInstaller.installCatalogArchive(entry, { dataDir }, {
      fetchBytes: async (_url, request) => ({
        url: 'https://example.test/FlaUI.zip',
        data: bytes.subarray(request.range.start, request.range.end + 1),
        rangeTotalBytes: bytes.byteLength,
      }),
      renamePath: async (source, target) => {
        renameAttempts += 1;
        if (renameAttempts === 1) {
          const error = new Error('simulated Windows lock');
          Object.assign(error, { code: 'EPERM' });
          throw error;
        }
        await rename(source, target);
      },
    });
    assert.equal(renameAttempts, 2);
    assert.equal(mcp.isCatalogInstalled(entry, { dataDir }), true);
  });
});

test('启动参数是固定形态：独立 profile、受控输出目录、不开高权限 caps', async () => {
  await withDataDir(async (dataDir) => {
    const entry = mcp.findCatalogEntry('playwright');
    const args = entry.args({ installRoot: path.join(dataDir, 'mcp', 'playwright'), dataDir, browser: 'chrome' });
    assert.deepEqual(args.filter((arg) => arg === '--browser'), ['--browser']);
    assert.ok(args.includes('chrome'));
    assert.ok(args.includes('--user-data-dir'));
    assert.ok(args.includes(path.join(dataDir, 'browser', 'profiles', 'default')));
    assert.ok(args.includes('--output-dir'));
    assert.ok(args.includes(path.join(dataDir, 'browser', 'downloads')));
    assert.ok(!args.includes('--caps'), '默认不开 vision / pdf / devtools（含 run-code）');
    assert.ok(!args.includes('--no-sandbox'));
    // 没探测到浏览器时不硬塞 --browser，让服务端自己报错，而不是悄悄去下一份 Chromium。
    const withoutBrowser = entry.args({ installRoot: 'x', dataDir, browser: null });
    assert.ok(!withoutBrowser.includes('--browser'));
  });
});

test('managed Playwright uses its installed Chromium executable inside the isolated browser profile', async () => {
  await withDataDir(async (dataDir) => {
    const executablePath = path.join(dataDir, 'browser', 'browsers', 'chromium', process.platform === 'win32' ? 'chrome.exe' : 'chrome');
    await mkdir(path.dirname(executablePath), { recursive: true });
    await writeFile(executablePath, 'fake Chromium');
    mcp.setCatalogEntryBrowserMode('playwright', 'managed', { dataDir });
    mcp.setCatalogEntryBrowserExecutablePath('playwright', executablePath, { dataDir });
    const server = mcp.catalogServerConfig(mcp.findCatalogEntry('playwright'), {
      dataDir, enabled: true, browser: { channel: null }, browserMode: 'managed',
    });
    const executableIndex = server.args.indexOf('--executable-path');
    assert.ok(executableIndex >= 0);
    assert.equal(server.args[executableIndex + 1], executablePath);
    assert.ok(server.args.includes('--user-data-dir'));
    assert.ok(!server.args.includes('--extension'));
  });
});

test('managed Playwright starts with the app-managed Chromium executable', async () => {
  await withDataDir(async (dataDir) => {
    const executablePath = path.join(dataDir, 'browser', 'browsers', 'chromium', process.platform === 'win32' ? 'chrome.exe' : 'chrome');
    await mkdir(path.dirname(executablePath), { recursive: true });
    await writeFile(executablePath, 'fake Chromium');
    await fakeInstall(dataDir);
    mcp.setCatalogEntryBrowserMode('playwright', 'managed', { dataDir });
    mcp.setCatalogEntryBrowserExecutablePath('playwright', executablePath, { dataDir });
    let serverConfig;
    await mcp.startCatalogServer('playwright', { dataDir }, {
      isAvailable: () => true,
      isInstalled: () => true,
      listTools: async (config) => { serverConfig = config; return []; },
    });
    assert.ok(serverConfig.args.includes('--executable-path'));
    assert.equal(serverConfig.args[serverConfig.args.indexOf('--executable-path') + 1], executablePath);
    assert.equal(mcp.catalogEntryEnabled('playwright', { dataDir }), true);
  });
});

test('Agent browser runtime installs missing MCP and Chromium before start, but honors an explicit disable', async () => {
  await withDataDir(async (dataDir) => {
    const executablePath = path.join(dataDir, 'browser', 'browsers', 'chromium', process.platform === 'win32' ? 'chrome.exe' : 'chrome');
    const calls = [];
    const result = await mcp.prepareAgentBrowserRuntime({ dataDir }, {
      platform: process.platform,
      isAvailable: () => true,
      isInstalled: () => false,
      install: async (id) => { calls.push(['install', id]); },
      detectBrowser: () => ({ channel: null, path: null }),
      installBrowser: async () => {
        await mkdir(path.dirname(executablePath), { recursive: true });
        await writeFile(executablePath, 'fake Chromium');
        calls.push(['browser-install']);
        return executablePath;
      },
      start: async (id, options) => {
        calls.push(['start', id, options.dataDir]);
        mcp.setCatalogEntryEnabled(id, true, { dataDir: options.dataDir });
      },
    });
    assert.deepEqual(result, { state: 'ready', installedNow: true, browserInstalledNow: true, catalogId: 'playwright' });
    assert.deepEqual(calls.map((call) => call[0]), ['install', 'browser-install', 'start']);
    assert.equal(mcp.catalogEntryBrowserMode('playwright', { dataDir }), 'managed');
    assert.equal(mcp.catalogEntryBrowserExecutablePath('playwright', { dataDir }), executablePath);
    assert.equal(mcp.catalogEntryEnabled('playwright', { dataDir }), true);

    mcp.setCatalogEntryEnabled('playwright', false, { dataDir });
    const disabled = await mcp.prepareAgentBrowserRuntime({ dataDir }, {
      platform: process.platform,
      isAvailable: () => { throw new Error('disabled browser must not check install availability'); },
      isInstalled: () => { throw new Error('disabled browser must not install'); },
      install: async () => { throw new Error('disabled browser must not install'); },
      start: async () => { throw new Error('disabled browser must not start'); },
      detectBrowser: () => ({ channel: null, path: null }),
      installBrowser: async () => { throw new Error('disabled browser must not install Chromium'); },
    });
    assert.equal(disabled.state, 'disabled');
    assert.match(disabled.reason, /MCP 设置中关闭/);
  });
});

test('failed implicit browser start clears only its automatic enabled state so a later task can retry', async () => {
  await withDataDir(async (dataDir) => {
    await assert.rejects(() => mcp.prepareAgentBrowserRuntime({ dataDir }, {
      platform: process.platform,
      isAvailable: () => true,
      isInstalled: () => true,
      detectBrowser: () => ({ channel: 'chrome', path: '/fake/chrome' }),
      start: async (id, options) => {
        mcp.setCatalogEntryEnabled(id, true, { dataDir: options.dataDir });
        throw new Error('temporary MCP startup failure');
      },
    }), /temporary MCP startup failure/);
    assert.equal(mcp.readCatalogState({ dataDir }).playwright?.enabled, undefined);
  });
});

test('系统浏览器探测：找到 Chrome 就不必再下一份 Chromium', async () => {
  await withDataDir(async (dir) => {
    const chrome = path.join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe');
    await mkdir(path.dirname(chrome), { recursive: true });
    await writeFile(chrome, '// fake chrome\n');
    const found = mcp.detectSystemBrowser('win32', { ProgramFiles: dir, 'ProgramFiles(x86)': path.join(dir, 'nope'), LOCALAPPDATA: path.join(dir, 'nope') });
    assert.equal(found.channel, 'chrome');
    assert.equal(found.path, chrome);
    const missing = mcp.detectSystemBrowser('win32', { ProgramFiles: path.join(dir, 'nope'), 'ProgramFiles(x86)': path.join(dir, 'nope'), LOCALAPPDATA: path.join(dir, 'nope') });
    assert.equal(missing.channel, null);
    assert.equal(mcp.detectSystemBrowser('plan9').channel, null, '不认识的平台直接当作没有');
  });
});

test('没装好就不出现在服务列表里，避免面板摆一个点不动的入口', async () => {
  await withDataDir(async (dataDir) => {
    assert.equal(mcp.catalogEntryEnabled('playwright', { dataDir }), false);
    mcp.setCatalogEntryEnabled('playwright', true, { dataDir });
    assert.equal(mcp.catalogEntryEnabled('playwright', { dataDir }), true);
    assert.deepEqual(mcp.listCatalogServers({ dataDir }), [], '没装好时即使开了开关也不返回');
    assert.equal(mcp.isCatalogInstalled(mcp.findCatalogEntry('playwright'), { dataDir }), false);
    assert.equal(mcp.catalogRuntimeStatus('playwright', { dataDir }).state, 'not_installed');
  });
});

test('装好并开启后，服务配置由代码生成：Node + 固定脚本 + 受控工作目录', async () => {
  await withDataDir(async (dataDir) => {
    const bin = await fakeInstall(dataDir);
    mcp.setCatalogEntryEnabled('playwright', true, { dataDir });
    const servers = mcp.listCatalogServers({ dataDir });
    assert.equal(servers.length, 1);
    const server = servers[0];
    assert.equal(server.id, 'playwright');
    assert.equal(server.transport, 'stdio');
    assert.equal(server.url, 'stdio://playwright');
    assert.equal(server.catalogId, 'playwright');
    assert.equal(server.command, process.execPath, '只能启动 Node 自己，不是用户能改的命令');
    assert.equal(server.args[0], bin);
    assert.equal(server.cwd, mcp.resolveCatalogWorkspace('playwright', { dataDir }));
    assert.equal(server.enabled, true);
    const idle = mcp.catalogRuntimeStatus('playwright', { dataDir });
    assert.equal(idle.state, 'installed');
    // 没在跑就谈不上「参数过期」：面板不能凭这个给一个不存在的进程挂警告。
    assert.equal(idle.argsStale, false);
    assert.equal(idle.startedBrowserPath, null);
  });
});

test('服务 id 必须能拼出合法的 function name', async () => {
  await withDataDir(async (dataDir) => {
    const server = mcp.catalogServerConfig(mcp.findCatalogEntry('playwright'), { dataDir, enabled: true, browser: { channel: 'chrome' } });
    const definitions = mcp.mcpToolDefinitions(server, [{ name: 'browser_navigate' }]);
    assert.deepEqual(definitions.map((tool) => tool.name), ['playwright__browser_navigate']);
    assert.equal(definitions[0].id, 'mcp:playwright:browser_navigate');
  });
});

test('白名单挡掉在服务进程里跑任意代码的工具', async () => {
  await withDataDir(async (dataDir) => {
    const entry = mcp.findCatalogEntry('playwright');
    assert.ok(!entry.allowedTools.includes('browser_run_code_unsafe'), 'run_code_unsafe 等于把整台机器交出去，必须排除');
    assert.ok(entry.allowedTools.includes('browser_click'));
    const server = mcp.catalogServerConfig(entry, { dataDir, enabled: true, browser: { channel: 'chrome' } });
    assert.deepEqual(server.enabledTools, [...entry.allowedTools], '白名单要落到服务配置里，不能只是写在目录上');
    // 上游多公布的工具默认不放行：上游升级不会自动新增能力。
    const definitions = mcp.mcpToolDefinitions(server, [
      { name: 'browser_click' },
      { name: 'browser_run_code_unsafe' },
      { name: 'browser_something_new' },
    ]);
    assert.deepEqual(definitions.map((tool) => tool.name), ['playwright__browser_click']);
  });
});

test('手动 MCP 连接也永远不下发 PowerShell 或 Registry 原始系统工具', () => {
  const server = {
    id: 'cursortouch-windows-mcp',
    name: 'Windows MCP',
    url: 'http://127.0.0.1:8080',
    enabled: true,
    allowWrite: true,
    enabledTools: ['Screenshot', 'Click', 'PowerShell', 'Run_PowerShell', 'Registry', 'read_registry_key'],
  };
  const definitions = mcp.mcpToolDefinitions(server, server.enabledTools.map((name) => ({
    name,
    annotations: { readOnlyHint: name === 'Screenshot' },
  })));
  assert.deepEqual(definitions.map((tool) => tool.mcp.toolName), ['Screenshot', 'Click']);

  const unrelatedServer = { ...server, id: 'registry-reference', name: 'Reference MCP' };
  const unrelated = mcp.mcpToolDefinitions(unrelatedServer, [{ name: 'Registry', annotations: { readOnlyHint: true } }]);
  assert.deepEqual(unrelated.map((tool) => tool.mcp.toolName), ['Registry']);
});

test('Windows desktop routing documents FlaUI control patterns and fallback limits', () => {
  const server = {
    id: 'windows-mcp', name: 'Windows Desktop', catalogId: 'windows-mcp',
    url: 'stdio://windows-mcp', enabled: true, allowWrite: true, lazy: true,
    enabledTools: ['windows_click', 'windows_fill', 'windows_launch', 'windows_snapshot'],
  };
  assert.deepEqual(mcp.mcpServersForTurn([server], '打开设备管理器'), [server]);
  assert.deepEqual(mcp.mcpServersForTurn([server], '今天天气怎么样'), []);

  const tools = mcp.mcpToolDefinitions(server, [
    { name: 'windows_click', description: 'Click a UI element.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: false } },
    { name: 'windows_fill', description: 'Fill a UI element.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: false } },
    { name: 'windows_launch', description: 'Launch an application.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: false } },
    { name: 'windows_snapshot', description: 'Read the UI tree.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  ]);
  const byName = new Map(tools.map((tool) => [tool.mcp.toolName, tool]));
  assert.match(byName.get('windows_click').description, /Invoke\/Toggle\/Selection/);
  assert.match(byName.get('windows_click').description, /real mouse input/);
  assert.match(byName.get('windows_fill').description, /ValuePattern/);
  assert.match(byName.get('windows_fill').description, /keyboard focus and typing/);
  assert.match(byName.get('windows_launch').description, /without moving the mouse/);
});

test('Windows-MCP missing user-specific executable falls back to Start Menu lookup by application name', () => {
  const server = { catalogId: 'windows-mcp' };
  const original = { mode: 'launch_executable', executable: 'C:\\Users\\someone\\Desktop\\Bilibili.exe', args: [] };
  assert.deepEqual(mcp.normalizeWindowsMcpAppArgs(server, 'App', original), { mode: 'launch', name: 'Bilibili' });
  assert.equal(mcp.normalizeWindowsMcpAppArgs(server, 'App', { mode: 'launch', name: 'Firewall' }).name, 'Firewall');
  assert.equal(mcp.normalizeWindowsMcpAppArgs({ catalogId: 'playwright' }, 'App', original), original);
});

test('a desktop-intent priority selects lazy Windows-MCP without loading the browser connector', () => {
  const windows = {
    id: 'windows-mcp', name: 'Windows Desktop', catalogId: 'windows-mcp',
    url: 'stdio://windows-mcp', enabled: true, allowWrite: true, lazy: true,
  };
  const browser = {
    id: 'playwright', name: 'Browser Control', catalogId: 'playwright',
    url: 'stdio://playwright', enabled: true, allowWrite: true, lazy: true,
  };
  assert.deepEqual(mcp.mcpServersForTurn([windows, browser], '打开防火墙'), []);
  assert.deepEqual(mcp.mcpServersForTurn([windows, browser], '打开防火墙', ['windows-mcp']), [windows]);
});

test('旧版 Windows-MCP 手动副本不会与内置连接器并行运行', async () => {
  await withDataDir(async (dataDir) => {
    const storeFile = path.join(dataDir, 'mcp', 'servers.json');
    await mkdir(path.dirname(storeFile), { recursive: true });
    await writeFile(storeFile, JSON.stringify({
      version: 1,
      servers: [
        { id: 'cursortouch-windows-mcp', name: 'windows-mcp', url: 'http://127.0.0.1:8080', enabled: true, allowWrite: true },
        { id: 'my-service', name: 'My service', url: 'https://example.com/mcp', enabled: true, allowWrite: false },
      ],
    }));
    const entry = mcp.findCatalogEntry('windows-mcp');
    const asset = entry.archive.assets[process.arch];
    const installRoot = path.join(mcp.resolveCatalogInstallRoot('windows-mcp', { dataDir }), 'runtime-0.2.1');
    const windowsBin = path.join(installRoot, asset?.executable || 'FlaUI.Mcp.exe');
    await mkdir(path.dirname(windowsBin), { recursive: true });
    await writeFile(windowsBin, 'fake');
    await writeFile(path.join(installRoot, '.sanmao-install.json'), JSON.stringify({ version: entry.version, sha256: asset?.sha256 }));
    mcp.setCatalogEntryEnabled('windows-mcp', true, { dataDir });

    const servers = mcp.listMcpServers({ dataDir });
    const expectedIds = ['my-service', ...(process.platform === 'win32' && asset ? ['windows-mcp'] : [])];
    assert.deepEqual(servers.map((server) => server.id), expectedIds);
    assert.equal(servers.filter((server) => server.catalogId === 'windows-mcp').length, process.platform === 'win32' && asset ? 1 : 0);
  });
});

test('开关是分开存的：读不到、写坏了都不影响用户自己配的服务', async () => {
  await withDataDir(async (dataDir) => {
    assert.deepEqual(mcp.readCatalogState({ dataDir }), {});
    assert.throws(() => mcp.setCatalogEntryEnabled('not-a-service', true, { dataDir }), /未知的本地服务/);
    mcp.setCatalogEntryEnabled('playwright', true, { dataDir });
    mcp.setCatalogEntryEnabled('playwright', false, { dataDir });
    assert.equal(mcp.catalogEntryEnabled('playwright', { dataDir }), false);
    const stateFile = mcp.resolveCatalogStateFile({ dataDir });
    assert.ok(stateFile.endsWith(path.join('mcp', 'catalog.json')));
  });
});

test('未安装就启动会直接说清楚，不会偷偷去装', async () => {
  await withDataDir(async (dataDir) => {
    await assert.rejects(() => mcp.startCatalogServer('playwright', { dataDir }), /还没安装/);
    await assert.rejects(() => mcp.installCatalogServer('unknown'), /未知的本地服务/);
    assert.throws(() => mcp.catalogRuntimeStatus('unknown'), /未知的本地服务/);
  });
});

test('停止服务会先落开关，再收进程', async () => {
  await withDataDir(async (dataDir) => {
    await fakeInstall(dataDir);
    mcp.setCatalogEntryEnabled('playwright', true, { dataDir });
    const status = mcp.stopCatalogServer('playwright', { dataDir });
    assert.equal(status.enabled, false);
    assert.equal(status.running, false);
    assert.deepEqual(mcp.listCatalogServers({ dataDir }), []);
  });
});

test('npm 路径来自 Node 自己的安装目录，找不到就返回 null', () => {
  const resolved = mcp.resolveNpmCliPath(process.execPath);
  assert.ok(resolved === null || path.isAbsolute(resolved));
  assert.equal(mcp.resolveNpmCliPath(path.join(os.tmpdir(), 'no-node-here', 'node')), null);
});

test('安装日志写在数据目录里，方便失败时回看', async () => {
  await withDataDir(async (dataDir) => {
    const file = mcp.resolveCatalogInstallLogFile('playwright', { dataDir });
    assert.ok(file.includes(path.join('mcp', 'logs')));
    assert.ok(file.endsWith('playwright-install.log'));
  });
});

test('接日常浏览器：扩展模式与内置模式互斥，模式存得住也进得了启动参数', async () => {
  await withDataDir(async (dataDir) => {
    const entry = mcp.findCatalogEntry('playwright');
    const installRoot = path.join(dataDir, 'mcp', 'playwright');
    const managed = entry.args({ installRoot, dataDir, browser: 'chrome', browserMode: 'managed' });
    assert.ok(managed.includes('--browser'));
    assert.ok(managed.includes('--user-data-dir'), '内置模式用独立 profile，不碰用户日常浏览器');
    assert.ok(!managed.includes('--extension'));
    const extension = entry.args({ installRoot, dataDir, browser: 'chrome', browserMode: 'extension' });
    assert.ok(extension.includes('--extension'));
    assert.ok(!extension.includes('--browser'), '--extension 会忽略 --browser，传了只会让人以为还能选浏览器');
    assert.ok(!extension.includes('--user-data-dir'), '接的是用户自己开着的浏览器，不能去动他的 profile');
    assert.deepEqual(extension.filter((arg) => arg === '--output-dir').length, 1, '两种模式都要把产物收进受控目录');
    // Playwright 默认接入系统默认浏览器；明确选择 managed 后仍可使用独立浏览器。
    assert.equal(mcp.catalogEntryBrowserMode('playwright', { dataDir }), 'extension');
    assert.equal(mcp.catalogEntryBrowserMode('filesystem', { dataDir }), 'managed', '非浏览器条目也有默认值，面板不用额外判断');
    mcp.setCatalogEntryBrowserMode('playwright', 'managed', { dataDir });
    assert.equal(mcp.catalogEntryBrowserMode('playwright', { dataDir }), 'managed');
    mcp.setCatalogEntryBrowserMode('playwright', 'extension', { dataDir });
    assert.equal(mcp.catalogEntryBrowserMode('playwright', { dataDir }), 'extension');
    assert.throws(() => mcp.setCatalogEntryBrowserMode('not-a-service', 'extension', { dataDir }), /未知的本地服务/);
    const config = mcp.catalogServerConfig(entry, { dataDir, enabled: true, browser: { channel: 'chrome' } });
    assert.ok(config.args.includes('--extension'), '切过模式之后，代码生成的启动参数要跟着变');
    // 引导信息要能直接渲染：商店地址和官方 id 对得上，权限说明不能是空的。
    assert.ok(entry.browserExtension.storeUrl.includes(entry.browserExtension.storeId));
    assert.equal(entry.browserExtension.storeId, 'mmlmfjhmonkocbjadbfplnigmagldckm', '必须是微软官方那份扩展');
    assert.ok(entry.browserExtension.note.includes('debugger') || entry.browserExtension.note.includes('调试器'));
  });
});

test('servers.json 里的同名旧副本不算数，也不会让内置条目出现两份', async () => {
  await withDataDir(async (dataDir) => {
    // 模拟早期版本遗留的副本：带 catalogId，白名单里还留着代码已经排除的 browser_run_code_unsafe。
    const storeFile = path.join(dataDir, 'mcp', 'servers.json');
    await mkdir(path.dirname(storeFile), { recursive: true });
    await writeFile(storeFile, JSON.stringify({
      version: 1,
      servers: [
        { id: 'playwright', name: '浏览器控制', url: 'https://example.com/old-copy', catalogId: 'playwright', enabled: true, allowWrite: true, enabledTools: ['browser_click', 'browser_run_code_unsafe'] },
        { id: 'my-github', name: '我的 GitHub', url: 'https://example.com/mcp', enabled: true },
      ],
    }, null, 2));
    await fakeInstall(dataDir);
    mcp.setCatalogEntryEnabled('playwright', true, { dataDir });
    const servers = mcp.listMcpServers({ dataDir });
    const ids = servers.map((server) => server.id);
    assert.deepEqual(ids, ['my-github', 'playwright'], '用户自己的服务照旧，内置条目只留代码这一份');
    assert.equal(new Set(ids).size, ids.length, '同一个 id 不能出现两条');
    const playwright = servers.find((server) => server.id === 'playwright');
    assert.equal(playwright.command, process.execPath, '命令来自代码，不来自旧副本');
    assert.equal(playwright.url, 'stdio://playwright');
    assert.ok(!playwright.enabledTools.includes('browser_run_code_unsafe'), '旧副本的白名单不许生效');
    assert.deepEqual(playwright.enabledTools, [...mcp.findCatalogEntry('playwright').allowedTools]);
    // 再兜一道：就算有人把服务配置里的白名单改成放行，工具表也不下发它。
    const definitions = mcp.mcpToolDefinitions({ ...playwright, enabledTools: ['browser_click', 'browser_run_code_unsafe'] }, [
      { name: 'browser_click' },
      { name: 'browser_run_code_unsafe' },
    ]);
    assert.deepEqual(definitions.map((tool) => tool.name), ['playwright__browser_click']);
  });
});

test('站点名单：空着不传参，填了才追加，写法放宽但拒绝乱填', async () => {
  await withDataDir(async (dataDir) => {
    await fakeInstall(dataDir);
    const entry = mcp.findCatalogEntry('playwright');

    // 不填 = 不限制：启动参数里不该出现这两个开关，默认行为和以前一模一样。
    const plain = mcp.catalogServerConfig(entry, { dataDir, enabled: true, browser: { channel: 'chrome' } });
    assert.equal(plain.args.some((arg) => String(arg).startsWith('--allowed-origins')), false);
    assert.equal(plain.args.some((arg) => String(arg).startsWith('--blocked-origins')), false);
    assert.deepEqual(mcp.catalogEntryOrigins('playwright', { dataDir }), { allowed: [], blocked: [] });

    mcp.setCatalogEntryOrigins(
      'playwright',
      { allowed: ['https://example.com', ' *.trusted.com ', 'https://example.com'], blocked: 'evil.com\nbad.example' },
      { dataDir },
    );
    assert.deepEqual(mcp.catalogEntryOrigins('playwright', { dataDir }), {
      allowed: ['https://example.com', '*.trusted.com'],
      blocked: ['evil.com', 'bad.example'],
    });

    const config = mcp.catalogServerConfig(entry, { dataDir, enabled: true, browser: { channel: 'chrome' } });
    const allowedAt = config.args.indexOf('--allowed-origins');
    const blockedAt = config.args.indexOf('--blocked-origins');
    assert.notEqual(allowedAt, -1);
    assert.equal(config.args[allowedAt + 1], 'https://example.com;*.trusted.com', '服务端按分号分隔解析');
    assert.equal(config.args[blockedAt + 1], 'evil.com;bad.example');

    // 扩展模式同样带名单：换的是浏览器，不是要不要限制站点。
    mcp.setCatalogEntryBrowserMode('playwright', 'extension', { dataDir });
    const extension = mcp.catalogServerConfig(entry, { dataDir, enabled: true, browser: { channel: 'chrome' } });
    assert.ok(extension.args.includes('--extension'));
    assert.equal(extension.args[extension.args.indexOf('--allowed-origins') + 1], 'https://example.com;*.trusted.com');

    // 填错一项就整次拒绝，并说清是哪一项：静默丢掉会让人以为限制生效了。
    assert.throws(() => mcp.setCatalogEntryOrigins('playwright', { allowed: ['http://exa mple.com'] }, { dataDir }), /不能含空格或分号/);
    assert.throws(() => mcp.setCatalogEntryOrigins('playwright', { allowed: ['???'] }, { dataDir }), /既不像网址也不像域名/);
    assert.throws(() => mcp.setCatalogEntryOrigins('playwright', { allowed: [`https://${'a'.repeat(220)}.com`] }, { dataDir }), /太长了/);
    assert.throws(() => mcp.setCatalogEntryOrigins('not-a-service', { allowed: ['a.com'] }, { dataDir }), /未知的本地服务/);
    assert.deepEqual(mcp.catalogEntryOrigins('playwright', { dataDir }).allowed, ['https://example.com', '*.trusted.com'], '被拒的那次不能改动已存的名单');

    // 条数封顶：再多就不是「限制几个站点」，而是抄一份导航站清单。
    const many = mcp.normalizeCatalogOrigins(Array.from({ length: mcp.MCP_CATALOG_MAX_ORIGINS + 10 }, (_, index) => `site${index}.example`));
    assert.equal(many.length, mcp.MCP_CATALOG_MAX_ORIGINS);
    mcp.setCatalogEntryOrigins('playwright', { allowed: many, blocked: [] }, { dataDir });
    assert.equal(mcp.catalogEntryOrigins('playwright', { dataDir }).allowed.length, mcp.MCP_CATALOG_MAX_ORIGINS);
  });
});
