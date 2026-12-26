import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createTsRequireSuite } from './ts-require.mjs';

const previous = process.env.SANMAO_DATA_DIR;
const data = await mkdtemp(path.join(os.tmpdir(), 'device-run-test-'));
process.env.SANMAO_DATA_DIR = data;
test.after(async () => {
  if (previous === undefined) delete process.env.SANMAO_DATA_DIR;
  else process.env.SANMAO_DATA_DIR = previous;
  await rm(data, { recursive: true, force: true, maxRetries: 4 });
});
const make = createTsRequireSuite();
function modules() {
  const load = make(process.cwd(), {
    '@/apps/api/agent-composition': { createAgentRuntimeObserver: () => ({ emit: () => {} }) },
    '@/lib/agent/hyperframes': {},
    '@/lib/providers': { chatCompletion: () => assert.fail('No model needed') },
    '@/lib/agent/local-device': { localDevicePort: null },
  });
  return { ...load('./apps/api/agent-assistant-runs'), ...load('./apps/api/agent-approval-continuation'),
    ...load('./apps/api/agent-local-device'), ...load('./lib/agent/approval') };
}
const app = modules();
const owner = 'session-one';
const local = { origin: 'http://localhost:3210', owner };
const select = make(process.cwd())('./packages/agent-core/local-device-request').selectLocalDeviceRequest;
const install = select('请帮我下载哔哩哔哩的桌面版应用，并安装到电脑上。');
const signal = new AbortController().signal;
const wingetSearchOutput = (name, id, version) => {
  const header = `${'Name'.padEnd(24)}${'Id'.padEnd(30)}${'Version'.padEnd(12)}Match Source`;
  const newline = String.fromCharCode(10);
  return header + newline + '-'.repeat(header.length) + newline
    + name.padEnd(24) + id.padEnd(30) + version.padEnd(12) + ' Tag: name winget';
};
const result = (body) => ({ kind: 'json', body });
async function settled(runId) {
  for (let i = 0; i < 200; i++) {
    const run = await app.readAgentAssistantRun(owner, runId);
    if (run.run.state !== 'running') return run;
    await wait(10);
  }
  assert.fail('run not settled');
}

test('local intent understands disk follow-ups and keeps package actions literal', () => {
  assert.deepEqual(install, { kind: 'package', packageId: 'Bilibili.Bilibili', action: 'install' });
  for (const [text, drive] of [['电脑C盘还有多少存储空间？','C'], ['请只读查询本机 C 盘剩余空间，并依据本机实际读取结果报告。不要修改任何文件。','C'], ['查一下我的D盘剩余空间','D'], ['我想问一下，D盘还有多少存储空间？','D'], ['how much free space is on my E drive?', 'E'], ['系统盘还有多少空间', undefined], ['再看看 F 盘剩余空间','F']]) {
    assert.deepEqual(select(text), { kind: 'disk', drive }, text);
  }
  assert.deepEqual(select('C盘和D盘还有多少空间？'), { kind: 'disk', drives: ['C', 'D'] });
  assert.deepEqual(select('那D盘呢？', { previousUserText: '电脑C盘还有多少存储空间？' }), { kind: 'disk', drive: 'D' });
  assert.deepEqual(select('那个E盘还有多少空间', { previousUserText: 'how much free space is on C drive?' }), { kind: 'disk', drive: 'E' });
  assert.deepEqual(select('what about D:?', { previousUserText: 'how much free space is on my C drive?' }), { kind: 'disk', drive: 'D' });
  assert.equal(select('那D盘呢？'), undefined, 'a follow-up without a disk-query context stays a normal model request');
  assert.equal(select('那D盘呢？', { previousUserText: '帮我安装微信' }), undefined, 'unrelated user context cannot authorize disk access');
  assert.deepEqual(select('我电脑的内存还有多少'), { kind: 'system', detail: 'memory' });
  assert.equal(select('本机 CPU 型号').detail, 'cpu');
  assert.equal(select('安装 VS Code').packageId, 'Microsoft.VisualStudioCode');
  assert.equal(select('查询微信版本').action, 'inspect');
  assert.equal(select('Is 7zip installed?').action, 'inspect');
  assert.equal(select('帮我安装桌面版微信').action, 'install');
  assert.deepEqual(select('帮我下载谷歌浏览器的安装包，放到磁盘上。'), { kind: 'package', packageId: 'Google.Chrome', action: 'download' });
  assert.deepEqual(select('请帮我下载哔哩哔哩桌面端的安装程序包。'), { kind: 'package', packageId: 'Bilibili.Bilibili', action: 'download' });
  assert.deepEqual(select('请帮我下载哔哩哔哩桌面端的安装程序包，下载完成后返回文件路径、文件大小和 SHA-256。'), {
    kind: 'package', packageId: 'Bilibili.Bilibili', action: 'download',
  });
  assert.deepEqual(select('下载哔哩哔哩桌面客户端安装包'), { kind: 'package', packageId: 'Bilibili.Bilibili', action: 'download' });
  assert.deepEqual(select('我想下载 Google Chrome 安装包。'), { kind: 'package', packageId: 'Google.Chrome', action: 'download' });
  assert.deepEqual(select('只下载微信安装包，不要安装'), { kind: 'package', packageId: 'Tencent.WeChat', action: 'download' });
  assert.deepEqual(select('下载 QQ 桌面版程序'), { kind: 'package', packageId: 'Tencent.QQ.NT', action: 'download' });
  const originalDownload = '请帮我下载哔哩哔哩桌面端的安装程序包。';
  assert.deepEqual(select('我知道肯定没下载，但你要自己帮我下载。', {
    previousUserText: originalDownload, allowIncompleteContinuation: true,
  }), { kind: 'package', packageId: 'Bilibili.Bilibili', action: 'download' });
  assert.deepEqual(select('你可以不用回我，直接帮我把任务做完。', {
    previousUserTexts: [originalDownload, '调用失败，为什么你老是报失败？'], allowIncompleteContinuation: true,
  }), { kind: 'package', packageId: 'Bilibili.Bilibili', action: 'download' });
  assert.equal(select('你可以不用回我，直接帮我把任务做完。', {
    previousUserTexts: [originalDownload], allowIncompleteContinuation: false,
  }), undefined, 'a stale completed operation is not replayed without recent incomplete evidence');
  assert.deepEqual(select('下载 Chrome 安装包，暂时不要安装'), { kind: 'package', packageId: 'Google.Chrome', action: 'download' });
  assert.deepEqual(select('能不能帮我下载 Chrome 安装包？'), { kind: 'package', packageId: 'Google.Chrome', action: 'download' });
  assert.deepEqual(select('download Google Chrome installer to disk'), { kind: 'package', packageId: 'Google.Chrome', action: 'download' });
  for (const text of ['可以下载 Chrome 吗？','能不能安装微信吗？','怎么下载 Chrome','如何安装微信','举例：安装微信','转述“安装微信”','下载哔哩哔哩的视频','下载 https://bilibili.com/video/x',
    '从网站下载并安装微信','安装微信和QQ','清理C盘并查看空间','请帮我装 foo.exe','装个浏览器','内存是什么','安装微信;shutdown',
    '安装微信\n和QQ','请搜索电脑C盘还有多少存储空间？','如何查询C盘空间','install git --custom xyz','下载 GitHub 技能']) assert.equal(select(text), undefined, text);
});

test('explicit HTTPS file links route to a general local downloader without stealing video requests', () => {
  assert.deepEqual(select('请帮我下载这个文件到本机：https://downloads.example.org/releases/tool.zip'), {
    kind: 'file', url: 'https://downloads.example.org/releases/tool.zip',
  });
  assert.deepEqual(select('Please download https://downloads.example.org/releases/tool.zip to my Downloads'), {
    kind: 'file', url: 'https://downloads.example.org/releases/tool.zip',
  });
  assert.deepEqual(select('把这个链接下载到桌面 https://downloads.example.org/releases/tool.zip'), {
    kind: 'file', url: 'https://downloads.example.org/releases/tool.zip', destination: 'desktop',
  });
  const longUrl = `https://downloads.example.org/file.zip?signature=${'a'.repeat(220)}`;
  assert.deepEqual(select(`请把这个文件下载到本机：${longUrl}`), { kind: 'file', url: longUrl });
  for (const prompt of [
    '请看看这个链接是否安全：https://downloads.example.org/releases/tool.zip',
    '请下载这个文件：https://downloads.example.org/releases/tool.zip',
    '下载这个文件：https://downloads.example.org/releases/tool.zip',
    '请下载到当前项目：https://downloads.example.org/releases/tool.zip',
    '下载这个视频：https://downloads.example.org/releases/video.mp4',
    '下载 https://www.bilibili.com/video/BV1234567890',
    'download https://youtube.com/watch?v=abc',
    '下载 https://downloads.example.org/a.zip 和 https://downloads.example.org/b.zip',
  ]) assert.equal(select(prompt), undefined, prompt);
});

test('general public file download writes a verified local artifact and reports an execution step', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const bytes = Buffer.from([0, 1, 2, 255, 13, 10]);
  const url = 'https://downloads.example.org/releases/tool.zip';
  const requests = [];
  const port = createLocalDevicePort({ platform: 'linux', homeDirectory: data, requestPublicHttps: async (target, init) => {
    requests.push({ target: String(target), method: init.method, signal: init.signal });
    return { response: new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.length) } }), dispose: async () => {} };
  } });
  const steps = [];
  const response = await app.runDeviceTurn(select(`请下载这个文件到本机：${url}`), {
    runId: 'general-file-download', signal, binding: local, port, onStep: step => steps.push(step),
  });
  assert.equal(response.ok, true);
  assert.match(response.message, /已下载并核对 tool\.zip/u);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].target, url);
  assert.equal(requests[0].method, 'GET');
  assert.deepEqual(steps.filter(step => step.state === 'succeeded').map(step => step.toolName), ['device_download']);
  const [file] = response.downloadedFiles;
  assert.equal(file.path, path.join(data, 'Downloads', 'SANMAO.AI', 'tool.zip'));
  assert.deepEqual(response.files.map(({ name, size, streamDownload }) => ({ name, size, streamDownload })), [
    { name: 'tool.zip', size: file.size, streamDownload: true },
  ]);
  assert.equal(response.files[0].downloadUrl, '/api/agent/download?path=' + encodeURIComponent(file.path));
  assert.equal(file.size, bytes.length);
  assert.equal(file.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.deepEqual(await readFile(file.path), bytes);

  const duplicate = await port.downloadFile(url, signal);
  assert.equal(duplicate.path, path.join(data, 'Downloads', 'SANMAO.AI', 'tool (2).zip'));
  assert.deepEqual(await readFile(duplicate.path), bytes);
});

test('general file downloads reject non-HTTPS and oversized responses before creating a deliverable', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  let requests = 0;
  const port = createLocalDevicePort({ platform: 'linux', homeDirectory: data, requestPublicHttps: async () => {
    requests += 1;
    return { response: new Response(null, { status: 200, headers: { 'content-length': String(2 * 1024 * 1024 * 1024 + 1) } }), dispose: async () => {} };
  } });
  await assert.rejects(port.downloadFile('http://downloads.example.org/releases/unsafe.zip', signal), /DOWNLOAD_URL_UNSAFE/u);
  await assert.rejects(port.downloadFile('https://downloads.example.org/releases/oversized.zip', signal), /DOWNLOAD_SIZE_LIMIT/u);
  assert.equal(requests, 1);
  assert.equal(await stat(path.join(data, 'Downloads', 'SANMAO.AI', 'oversized.zip')).then(() => true, () => false), false);
});

test('local intent routes installed application inventory and explicit desktop download requests', () => {
  assert.deepEqual(select('我电脑上装了哪些软件'), { kind: 'applications', detail: 'list' });
  assert.deepEqual(select('查看本机目前安装了多少应用程序'), { kind: 'applications', detail: 'count' });
  assert.deepEqual(select('我电脑上目前装了几个桌面软件。'), { kind: 'applications', detail: 'count' });
  assert.deepEqual(select('How many desktop apps are installed on my PC?'), { kind: 'applications', detail: 'count' });
  for (const prompt of ['帮我下载 QQ 的安装程序包，放到桌面。', 'download QQ installer to my desktop']) {
    assert.deepEqual(select(prompt), { kind: 'package', packageId: 'Tencent.QQ.NT', action: 'download', destination: 'desktop' });
  }
  for (const prompt of ['下载 QQ 的安装程序包到 D 盘', '下载 QQ 到桌面并运行它', '安装软件', '怎么查看本机软件列表']) assert.equal(select(prompt), undefined);
  assert.deepEqual(select('下载 Google Chrome 安装包到我的桌面'), {
    kind: 'package', packageId: 'Google.Chrome', action: 'download', destination: 'desktop',
  });
  assert.deepEqual(select('请帮我安装 Obsidian'), { kind: 'package', packageQuery: 'Obsidian', action: 'install' });
  assert.deepEqual(select('安装 Obsidian.Obsidian'), { kind: 'package', packageQuery: 'Obsidian.Obsidian', action: 'install' });
  assert.deepEqual(select('只下载 Blender 安装包，不要安装'), { kind: 'package', packageQuery: 'Blender', action: 'download' });
  assert.deepEqual(select('download DaVinci Resolve installer to my desktop'), {
    kind: 'package', packageQuery: 'DaVinci Resolve', action: 'download', destination: 'desktop',
  });
  for (const prompt of ['安装微信和QQ', '安装 Telegram 和 Signal', '下载 GitHub 技能', '安装软件', 'install git --custom xyz']) {
    assert.equal(select(prompt), undefined, prompt);
  }
});

test('unknown Windows software names resolve only to one exact official-source match before installation', async () => {
  const request = select('请帮我安装 Obsidian');
  const actions = [];
  let installed = false;
  const response = await app.runDeviceTurn(request, {
    runId: 'dynamic-package-install', signal, binding: local, approvalPolicy: 'full',
    port: {
      async preparePackageManager() {
        actions.push(['prepare']);
      },
      async resolvePackage(query) {
        actions.push(['resolve', query]);
        return { matches: [{ packageId: 'Obsidian.Obsidian', name: 'Obsidian' }], complete: true };
      },
      async inspect(id, _signal, purpose) {
        assert.equal(id, 'Obsidian.Obsidian');
        actions.push(['inspect', purpose]);
        return { installed: installed ? '1.8.10' : null, available: '1.8.10' };
      },
      async install(id, version) {
        actions.push(['install', id, version]);
        installed = true;
        return 'completed';
      },
    },
  });
  assert.equal(response.ok, true);
  assert.match(response.message, /已从本机重新读取并核实 Obsidian 1\.8\.10/u);
  assert.deepEqual(actions.map(action => action[0]), ['prepare', 'resolve', 'inspect', 'inspect', 'install', 'inspect']);
});

test('dynamic software lookup stops on ambiguity or an incomplete WinGet result set', async () => {
  const request = select('安装 Obsidian');
  for (const [lookup, expected] of [
    [{ matches: [{ packageId: 'Obsidian.Obsidian', name: 'Obsidian' }, { packageId: 'Vendor.Obsidian', name: 'Obsidian' }], complete: true }, /找到多个同名/u],
    [{ matches: [{ packageId: 'Obsidian.Obsidian', name: 'Obsidian' }], complete: false }, /达到安全上限/u],
  ]) {
    let installed = false;
    const response = await app.runDeviceTurn(request, {
      runId: 'dynamic-package-ambiguous', signal, binding: local, approvalPolicy: 'full',
      port: {
        resolvePackage: async () => lookup,
        inspect: async () => assert.fail('Ambiguous lookups must not inspect or install a package'),
        install: async () => { installed = true; return 'completed'; },
      },
    });
    assert.equal(response.verificationGap, 'tool_incomplete');
    assert.match(response.message, expected);
    assert.equal(installed, false);
  }
  let installs = 0;
  const selected = select('安装 Obsidian.Obsidian');
  const resolvedById = await app.runDeviceTurn(selected, {
    runId: 'dynamic-package-id-follow-up', signal, binding: local, approvalPolicy: 'full',
    port: {
      resolvePackage: async query => {
        assert.equal(query, 'Obsidian.Obsidian');
        return { matches: [{ packageId: 'Obsidian.Obsidian', name: 'Obsidian' }], complete: true };
      },
      inspect: async () => ({ installed: installs ? '1.8.10' : null, available: '1.8.10' }),
      install: async () => { installs += 1; return 'completed'; },
    },
  });
  assert.equal(resolvedById.ok, true);
  assert.equal(installs, 1, 'a precise ID from the ambiguity result must complete the original request');
});

test('curated software IDs download directly without a blocking name search', async () => {
  const request = { kind: 'package', packageId: 'Microsoft.VisualStudioCode', action: 'download' };
  const actions = [];
  const directory = path.join(data, 'refreshed-package', 'VSCode');
  const response = await app.runDeviceTurn(request, {
    runId: 'curated-package-refresh', signal, binding: local, approvalPolicy: 'full',
    port: {
      preparePackageManager: async () => { actions.push('prepare'); },
      inspect: async (id, _signal, purpose) => {
        actions.push('inspect:' + id);
        assert.equal(id, 'Microsoft.VisualStudioCode');
        assert.equal(purpose, 'download');
        return { installed: null, available: '1.2.3' };
      },
      download: async (id, version) => {
        actions.push('download:' + id + ':' + version);
        assert.equal(id, 'Microsoft.VisualStudioCode');
        return { status: 'completed', directory, files: [{
          path: path.join(directory, 'VSCodeSetup.exe'), size: 12, sha256: createHash('sha256').update('installer').digest('hex'),
        }] };
      },
    },
  });
  assert.equal(response.ok, true);
  assert.match(response.message, /已下载并核对 Visual Studio Code 当前版本/u);
  assert.deepEqual(response.files.map(file => file.name), ['VSCodeSetup.exe']);
  assert.equal(response.files[0].streamDownload, true);
  assert.deepEqual(actions, ['prepare', 'download:Microsoft.VisualStudioCode:undefined']);
});
test('WinGet name lookup is source-pinned, exact-name filtered, and rejects unknown output formats', async () => {
  const { createLocalDevicePort, readWingetPackageNameMatches, readWingetPackageIdMatches } = make(process.cwd())('./lib/agent/local-device');
  const source = JSON.stringify({ Name: 'winget', Arg: 'https://cdn.winget.microsoft.com/cache',
    Type: 'Microsoft.PreIndexed.Package', Identifier: 'Microsoft.Winget.Source_8wekyb3d8bbwe' });
  const header = `${'Name'.padEnd(24)}${'Id'.padEnd(30)}${'Version'.padEnd(12)}Match Source`;
  const row = (name, id, version) => `${name.padEnd(24)}${id.padEnd(30)}${version.padEnd(12)}Tag: name winget`;
  const output = `${header}\n${'-'.repeat(header.length)}\n${row('Obsidian', 'Obsidian.Obsidian', '1.8.10')}\n${row('Obsidian', 'Vendor.Obsidian', '2.0.0')}`;
  const calls = [];
  const port = createLocalDevicePort({ platform: 'win32', runWinget: async args => {
    calls.push(args);
    if (args[0] === 'source') return { code: 0, output: source };
    if (args[0] === 'search') return { code: 0, output };
    assert.fail('Unexpected WinGet command: ' + args.join(' '));
  } });
  const lookup = await port.resolvePackage('Obsidian', signal);
  assert.deepEqual(lookup, { matches: [
    { packageId: 'Obsidian.Obsidian', name: 'Obsidian' }, { packageId: 'Vendor.Obsidian', name: 'Obsidian' },
  ], complete: true });
  assert.deepEqual(calls[1], ['search', '--name', 'Obsidian', '--source', 'winget', '--count', '50', '--disable-interactivity', '--output-locale', 'en-US']);
  const byId = await port.resolvePackage('Obsidian.Obsidian', signal);
  assert.deepEqual(byId, { matches: [{ packageId: 'Obsidian.Obsidian', name: 'Obsidian' }], complete: true });
  assert.deepEqual(calls[3], ['search', '--id', 'Obsidian.Obsidian', '--exact', '--source', 'winget', '--count', '50', '--disable-interactivity', '--output-locale', 'en-US']);
  assert.deepEqual(readWingetPackageNameMatches('obsidian', { code: 0, output }), { matches: lookup.matches, complete: true });
  assert.deepEqual(readWingetPackageIdMatches('Obsidian.Obsidian', { code: 0, output }), { matches: [lookup.matches[0]], complete: true });
  const wideHeader = `${'Name'.padEnd(39)}${'Id'.padEnd(39)}Version`;
  const longIdOutput = `${wideHeader}\n${'-'.repeat(wideHeader.length)}\n${'QQ'.padEnd(39)}${'Tencent.QQ.NT'.padEnd(39)}9.9.38.55173\n${'LiteLoaderQQNT Installer (Pyinstaller)'.padEnd(39)}Mzdyl.LiteLoaderQQNT_Install.PyInstaller 1.18.1`;
  assert.deepEqual(readWingetPackageNameMatches('QQ', { code: 0, output: longIdOutput }), {
    matches: [{ packageId: 'Tencent.QQ.NT', name: 'QQ' }], complete: true,
  }, 'a third-party ID wider than WinGet’s padded column cannot corrupt other exact-name results');
  assert.throws(() => readWingetPackageNameMatches('Obsidian', { code: 0, output: 'unexpected localized table' }), /WINGET_SEARCH_UNCONFIRMED/u);
  assert.throws(() => readWingetPackageNameMatches('Obsidian', { code: 1, output: "Unknown argument: --output-locale" }), /WINGET_OUTPUT_LOCALE_UNSUPPORTED/u);
});

test('WinGet installer metadata pins the exact version, parses official URL and SHA-256, then uses resumable transfer', async () => {
  const { createLocalDevicePort, readWingetInstallerMetadata } = make(process.cwd())('./lib/agent/local-device');
  const homeDirectory = path.join(data, 'manifest-resumable-download');
  const calls = [];
  const installerBytes = Buffer.from('official installer bytes');
  const expectedHash = createHash('sha256').update(installerBytes).digest('hex');
  const installerUrl = 'https://downloads.example.test/QQ%20Installer.exe';
  const source = JSON.stringify({ Name: 'winget', Arg: 'https://cdn.winget.microsoft.com/cache',
    Type: 'Microsoft.PreIndexed.Package', Identifier: 'Microsoft.Winget.Source_8wekyb3d8bbwe' });
  const port = createLocalDevicePort({ platform: 'win32', homeDirectory, useResumableDownload: true,
    runWinget: async args => {
      calls.push(args);
      if (args[0] === 'source') return { code: 0, output: source };
      if (args[0] === 'show') return { code: 0, output: `Found QQ [Tencent.QQ.NT]\nVersion: 9.9.38.55173\nInstaller Url: ${installerUrl}\nInstaller SHA256: ${expectedHash}` };
      assert.fail('WinGet must not perform an opaque full-file download in resumable mode');
    },
    resumableDownload: async (id, version, directory, receivedSignal) => {
      calls.push(['resume', id, version, directory]);
      assert.equal(receivedSignal, signal);
      assert.equal(id, 'Tencent.QQ.NT');
      assert.equal(version, '9.9.38.55173');
      return { path: path.join(directory, 'QQ Installer.exe'), size: installerBytes.length, sha256: expectedHash };
    },
  });
  const response = await app.runDeviceTurn(select('下载 QQ 桌面版程序'), {
    runId: 'manifest-resumable-download', signal, binding: local, approvalPolicy: 'full', port,
  });
  assert.equal(response.ok, true, JSON.stringify(response));
  assert.match(response.message, /已下载并核对 QQ 当前版本/u);
  assert.deepEqual(readWingetInstallerMetadata('Installer Url: ' + installerUrl + String.fromCharCode(10) + 'Installer SHA256: ' + expectedHash), { url: installerUrl, sha256: expectedHash, filename: 'QQ_Installer.exe' });
  assert.equal(calls.at(-1)[0], 'resume');
});

test('WinGet installer metadata rejects multiple candidates and credential-bearing URLs', () => {
  const { readWingetInstallerMetadata } = make(process.cwd())('./lib/agent/local-device');
  const valid = 'Installer Url: https://downloads.example.test/installer.exe' + String.fromCharCode(10)
    + 'Installer SHA256: ' + 'a'.repeat(64);
  assert.equal(readWingetInstallerMetadata(valid).filename, 'installer.exe');
  assert.throws(() => readWingetInstallerMetadata(valid + String.fromCharCode(10)
    + 'Installer Url: https://other.example.test/installer.exe'), /WINGET_INSTALLER_METADATA_UNCONFIRMED/u);
  assert.throws(() => readWingetInstallerMetadata('Installer Url: https://downloads.example.test/installer.exe'
    + String.fromCharCode(10) + 'Installer SHA256: ' + 'a'.repeat(64) + String.fromCharCode(10)
    + 'Installer SHA256: ' + 'b'.repeat(64)), /WINGET_INSTALLER_METADATA_UNCONFIRMED/u);
  assert.throws(() => readWingetInstallerMetadata('Installer Url: https://user:pass@downloads.example.test/installer.exe'
    + String.fromCharCode(10) + 'Installer SHA256: ' + 'a'.repeat(64)), /WINGET_INSTALLER_METADATA_UNCONFIRMED/u);
  assert.throws(() => readWingetInstallerMetadata('Installer Url: https://downloads.example.test/%ZZ.exe'
    + String.fromCharCode(10) + 'Installer SHA256: ' + 'a'.repeat(64)), /WINGET_INSTALLER_METADATA_UNCONFIRMED/u);
});

test('installed application inventory is read-only, bounded, and reported from the native receipt', async () => {
  const names = Array.from({ length: 45 }, (_, index) => `Desktop App ${index + 1}`);
  const steps = [];
  const response = await app.runDeviceTurn({ kind: 'applications', detail: 'list' }, {
    runId: 'application-inventory-run', signal, binding: local,
    port: { applications: async receivedSignal => { assert.equal(receivedSignal, signal); return names; } },
    onStep: step => steps.push(step),
  });
  assert.equal(response.ok, true);
  assert.match(response.message, /本机已登记的桌面软件共 45 项/u);
  assert.match(response.message, /Desktop App 40/u);
  assert.match(response.message, /另有 5 项未展开/u);
  assert.doesNotMatch(response.message, /Desktop App 41/u);
  assert.deepEqual(steps.filter(step => step.state === 'succeeded').map(step => step.toolName), ['device_applications']);
});

test('desktop download destination is passed through and only a verified receipt is delivered', async () => {
  const request = select('下载 Google Chrome 安装包到桌面');
  const directory = path.join(data, 'desktop-download', 'Chrome');
  const installer = path.join(directory, 'ChromeSetup.exe');
  let destination;
  const response = await app.runDeviceTurn(request, {
    runId: 'desktop-download-run', signal, binding: local,
    port: {
      inspect: async () => ({ installed: null, available: '1.2.3' }),
      download: async (_id, _version, _signal, selectedDestination) => {
        destination = selectedDestination;
        return { status: 'completed', directory, files: [{
          path: installer, size: 12, sha256: createHash('sha256').update('installer').digest('hex'),
        }] };
      },
    },
  });
  assert.equal(destination, 'desktop');
  assert.equal(response.ok, true);
  assert.deepEqual(response.downloadedFiles.map(file => file.path), [installer]);
  assert.match(response.message, /已下载并核对 Google Chrome/u);
});

test('QQ desktop download uses the exact Tencent NT ID without a preliminary package search', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const request = select('帮我下载 QQ 的安装程序包。');
  assert.equal(request.packageId, 'Tencent.QQ.NT');
  const commands = [];
  const installer = Buffer.from('synthetic QQ NT installer bytes');
  const source = JSON.stringify({ Name: 'winget', Arg: 'https://cdn.winget.microsoft.com/cache',
    Type: 'Microsoft.PreIndexed.Package', Identifier: 'Microsoft.Winget.Source_8wekyb3d8bbwe' });
  const port = createLocalDevicePort({ platform: 'win32', homeDirectory: path.join(data, 'qq-nt-download-home'), runWinget: async args => {
    commands.push(args);
    if (args[0] === 'source') return { code: 0, output: source };
    assert.equal(args[0], 'download');
    assert.equal(args.includes('--version'), false, 'WinGet resolves the current version in its download operation');
    const directory = args[args.indexOf('--download-directory') + 1];
    await writeFile(path.join(directory, 'QQSetup.exe'), installer);
    return { code: 0, output: '' };
  } });
  const response = await app.runDeviceTurn(request, {
    runId: 'qq-current-package-download', signal, binding: local, approvalPolicy: 'full', port,
  });
  assert.equal(response.resultState, undefined, JSON.stringify({ response, commands }));
  assert.match(response.message, /已下载并核对 QQ 当前版本/u);
  assert.equal(response.downloadedFiles[0].sha256, createHash('sha256').update(installer).digest('hex'));
  assert.equal(commands.filter(args => args[0] === 'download').length, 1);
  assert.deepEqual(commands.map(args => args[0]), ['source', 'source', 'download']);
});
test('multi-drive reads are visible per drive and incomplete results are never reported as verified', async () => {
  const reads = [];
  const steps = [];
  const request = { kind: 'disk', drives: ['C', 'D'] };
  const options = {
    runId: 'multi-disk-run', signal, binding: local,
    port: {
      disk: async drive => {
        reads.push(drive);
        return drive === 'D'
          ? { root: 'D:', total: 1000, available: 500, free: 400 }
          : { root: 'C:', total: 1000, available: 500, free: 600 };
      },
      system: () => assert.fail('System facts are not part of a disk request'),
      inspect: async () => assert.fail('Package inspection is not part of a disk request'),
      install: async () => assert.fail('Installation is not part of a disk request'),
      download: async () => assert.fail('Download is not part of a disk request'),
    },
    onStep: step => steps.push(step),
  };
  const response = await app.runDeviceTurn(request, options);
  assert.equal(response.verificationGap, 'tool_incomplete');
  assert.equal(response.resultState, 'partial');
  assert.match(response.message, /未能读取指定设备信息/u);
  assert.deepEqual(reads, ['C', 'D']);
  assert.deepEqual(steps.filter(step => step.state === 'running').map(step => step.label), ['读取并核对 C: 容量', '读取并核对 D: 容量']);
  assert.deepEqual(steps.filter(step => step.state === 'succeeded').map(step => step.label), ['读取并核对 C: 容量']);
  assert.deepEqual(steps.filter(step => step.state === 'failed').map(step => step.label), ['读取并核对 D: 容量']);
});
test('WinGet download saves a fresh curated package folder and hashes the actual file', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const homeDirectory = path.join(data, 'adapter-home');
  const installer = Buffer.from('synthetic Chrome installer bytes');
  const calls = [];
  const runWinget = async (args, receivedSignal, timeout) => {
    assert.equal(receivedSignal, signal);
    calls.push({ args, timeout });
    if (args[0] === 'source') return { code: 0, output: JSON.stringify({
      Name: 'winget', Arg: 'https://cdn.winget.microsoft.com/cache', Type: 'Microsoft.PreIndexed.Package',
      Identifier: 'Microsoft.Winget.Source_8wekyb3d8bbwe',
    }) };
    if (args[0] === 'download') {
      const directory = args[args.indexOf('--download-directory') + 1];
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, 'ChromeSetup.exe'), installer);
      return { code: 0, output: '' };
    }
    assert.fail('Unexpected WinGet command: ' + args.join(' '));
  };
  const port = createLocalDevicePort({ platform: 'win32', homeDirectory, runWinget });
  const receipt = await port.download('Google.Chrome', '1.2.3', signal);
  assert.equal(receipt.status, 'completed');
  assert.equal(receipt.files.length, 1);
  const downloadRoot = path.join(homeDirectory, 'Downloads', 'SANMAO.AI');
  const relativeDirectory = path.relative(downloadRoot, receipt.directory);
  assert.ok(relativeDirectory && relativeDirectory !== '..' && !relativeDirectory.startsWith('..' + path.sep) && !path.isAbsolute(relativeDirectory));
  assert.equal(path.dirname(receipt.files[0].path), receipt.directory);
  assert.equal(receipt.files[0].size, installer.length);
  assert.equal(receipt.files[0].sha256, createHash('sha256').update(installer).digest('hex'));
  assert.deepEqual(calls[1].args.slice(0, 7), ['download', '--source', 'winget', '--id', 'Google.Chrome', '--exact', '--disable-interactivity']);
  assert.equal(calls[1].args[calls[1].args.indexOf('--version') + 1], '1.2.3');
  assert.equal(calls[1].timeout, 300_000);
});

test('WinGet resolves the current version while downloading a curated package without a blocking search call', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const homeDirectory = path.join(data, 'latest-package-home');
  const installer = Buffer.from('synthetic latest QQ installer bytes');
  const calls = [];
  const source = JSON.stringify({ Name: 'winget', Arg: 'https://cdn.winget.microsoft.com/cache',
    Type: 'Microsoft.PreIndexed.Package', Identifier: 'Microsoft.Winget.Source_8wekyb3d8bbwe' });
  const port = createLocalDevicePort({ platform: 'win32', homeDirectory, runWinget: async args => {
    calls.push(args);
    if (args[0] === 'source') return { code: 0, output: source };
    assert.equal(args[0], 'download');
    const directory = args[args.indexOf('--download-directory') + 1];
    await writeFile(path.join(directory, 'QQSetup.exe'), installer);
    return { code: 0, output: '' };
  } });
  const receipt = await port.download('Tencent.QQ.NT', undefined, signal);
  assert.equal(receipt.status, 'completed');
  assert.match(receipt.directory, /Tencent\.QQ\.NT_latest_/u);
  assert.equal(calls.filter(args => args[0] === 'source').length, 1);
  assert.equal(calls.filter(args => args[0] === 'download').length, 1);
  assert.equal(calls.some(args => args[0] === 'search' || args.includes('--version')), false);
  assert.equal(receipt.files[0].sha256, createHash('sha256').update(installer).digest('hex'));
});

test('a timed-out read-only WinGet search is retried once and the task continues to download', async () => {
  const events = [];
  let lookups = 0;
  const directory = path.resolve('Downloads', 'SANMAO.AI', 'Obsidian_latest_probe');
  const request = select('下载 Obsidian');
  const port = {
    resolvePackage: async query => {
      events.push('resolve:' + query);
      lookups += 1;
      if (lookups === 1) throw new Error('WINGET_UNCONFIRMED');
      return { matches: [{ packageId: 'Obsidian.Obsidian', name: 'Obsidian' }], complete: true };
    },
    download: async (id, version, _signal, destination) => {
      events.push(['download', id, version, destination]);
      return { status: 'completed', directory, files: [{ path: path.join(directory, 'Obsidian.exe'), size: 9, sha256: 'd'.repeat(64) }] };
    },
  };
  const steps = [];
  const result = await app.runDeviceTurn(request, { port, signal, binding: local, runId: 'safe-search-retry', onStep: step => steps.push(step) });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(lookups, 2);
  assert.deepEqual(events, ['resolve:Obsidian', 'resolve:Obsidian', ['download', 'Obsidian.Obsidian', undefined, 'downloads']]);
  assert.equal(steps.filter(step => step.state === 'failed').length, 1);
  assert.ok(steps.some(step => step.label.includes('安全重试') && step.state === 'succeeded'));
});

test('a confirmed WinGet download failure cleans its staging directory and safely retries the same package version', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const homeDirectory = path.join(data, 'retry-download-home');
  const installer = Buffer.from('synthetic QQ installer after retry');
  const calls = [];
  const steps = [];
  const downloadDirectories = [];
  let downloadAttempts = 0;
  const source = JSON.stringify({ Name: 'winget', Arg: 'https://cdn.winget.microsoft.com/cache',
    Type: 'Microsoft.PreIndexed.Package', Identifier: 'Microsoft.Winget.Source_8wekyb3d8bbwe' });
  const port = createLocalDevicePort({ platform: 'win32', homeDirectory, runWinget: async args => {
    calls.push(args);
    if (args[0] === 'source') return { code: 0, output: source };
    if (args[0] === 'search') return { code: 0, output: wingetSearchOutput('QQ', 'Tencent.QQ.NT', '9.9.9') };
    assert.equal(args[0], 'download');
    const directory = args[args.indexOf('--download-directory') + 1];
    downloadDirectories.push(directory);
    downloadAttempts++;
    await mkdir(directory, { recursive: true });
    if (downloadAttempts === 1) {
      await writeFile(path.join(directory, 'partial.tmp'), 'incomplete');
      return { code: 1, output: 'transient package download failure' };
    }
    await writeFile(path.join(directory, 'QQSetup.exe'), installer);
    return { code: 0, output: '' };
  } });
  const response = await app.runDeviceTurn(select('帮我下载 QQ 的安装程序包。'), {
    runId: 'device-download-safe-retry', signal, binding: local, approvalPolicy: 'full', port,
    onStep: step => steps.push(step),
  });
  assert.equal(response.resultState, undefined, JSON.stringify(response));
  assert.equal(response.downloadedFiles.length, 1, JSON.stringify(response));
  assert.equal(response.downloadedFiles[0].sha256, createHash('sha256').update(installer).digest('hex'));
  assert.equal(downloadAttempts, 2, 'one confirmed nonzero exit is retried once');
  assert.notEqual(downloadDirectories[0], downloadDirectories[1], 'each attempt uses a new isolated staging directory');
  await assert.rejects(stat(downloadDirectories[0]), { code: 'ENOENT' }, 'the failed attempt leaves no partial files');
  assert.equal((await stat(downloadDirectories[1])).isDirectory(), true, 'the successful package remains available');
  const terminalSteps = steps.filter(step => step.state !== 'running');
  assert.deepEqual(terminalSteps.map(step => [step.label, step.state]), [
    ['检查并准备本机 WinGet 包管理器', 'succeeded'],
    ['从已核验的 WinGet 源下载 QQ 当前版本', 'failed'],
    ['下载失败且临时文件已清理，正在安全重试 QQ', 'succeeded'],
  ]);
  assert.equal(calls.filter(args => args[0] === 'download').length, 2);
});

test('an uncertain WinGet download outcome is not automatically repeated', async () => {
  const request = select('帮我下载 QQ 的安装程序包。');
  let downloadCalls = 0;
  const response = await app.runDeviceTurn(request, {
    runId: 'device-download-unknown', signal, binding: local,
    port: {
      inspect: async () => ({ installed: null, available: '9.9.9' }),
      download: async () => {
        downloadCalls++;
        return { status: 'unknown', directory: path.join(data, 'uncertain-download'), files: [] };
      },
    },
  });
  assert.equal(downloadCalls, 1);
  assert.equal(response.resultState, 'partial');
  assert.match(response.message, /状态无法确认，未自动重试/u);
  assert.doesNotMatch(response.message, /完整性核验后已完成/u);
});

test('a failed download is not retried when its private staging directory could not be cleaned', async () => {
  const request = select('帮我下载 QQ 的安装程序包。');
  const directory = path.join(data, 'uncleanable-download');
  let downloadCalls = 0;
  const response = await app.runDeviceTurn(request, {
    runId: 'device-download-cleanup-failed', signal, binding: local,
    port: {
      inspect: async () => ({ installed: null, available: '9.9.9' }),
      download: async () => {
        downloadCalls++;
        return { status: 'failed', retryable: true, cleanup: 'failed', directory, files: [] };
      },
    },
  });
  assert.equal(downloadCalls, 1, 'a retained partial directory blocks a second transfer');
  assert.equal(response.resultState, 'partial');
  assert.match(response.message, /未能确认清理临时文件；为避免重复下载未重试/u);
  assert.match(response.message, /uncleanable-download/u);
});

test('WinGet success without a verifiable package receipt is not replayed', async () => {
  const request = select('帮我下载 QQ 的安装程序包。');
  const directory = path.join(data, 'unverified-download');
  let downloadCalls = 0;
  const response = await app.runDeviceTurn(request, {
    runId: 'device-download-unverified', signal, binding: local,
    port: {
      inspect: async () => ({ installed: null, available: '9.9.9' }),
      download: async () => {
        downloadCalls++;
        return { status: 'failed', directory, files: [] };
      },
    },
  });
  assert.equal(downloadCalls, 1, 'a successful but empty or invalid receipt is not a transient command failure');
  assert.equal(response.resultState, 'partial');
  assert.match(response.message, /下载未通过完整性核验/u);
  assert.match(response.message, /unverified-download/u);
});

test('oversized installer receipts stay incomplete before delivery', async () => {
  const { LOCAL_PACKAGE_DOWNLOAD_MAX_BYTES } = make(process.cwd())('./packages/contracts/local-device');
  const request = select('download Google Chrome installer');
  const directory = path.join(data, 'oversized-download');
  const file = path.join(directory, 'ChromeSetup.exe');
  const response = await app.runDeviceTurn(request, {
    runId: 'oversized-download-run', signal, binding: local,
    port: {
      inspect: async () => ({ installed: null, available: '1.2.3' }),
      download: async () => ({ status: 'completed', directory, files: [{
        path: file, size: LOCAL_PACKAGE_DOWNLOAD_MAX_BYTES + 1, sha256: 'a'.repeat(64),
      }] }),
    },
  });
  assert.equal(response.verificationGap, 'tool_incomplete');
  assert.match(response.message, /未通过完整性核验/u);
  assert.equal(response.downloadedFiles, undefined);
});

test('exact package receipts reject unknown, mislabeled, truncated and ambiguous versions', () => {
  const { readExactPackageVersion: parse } = make(process.cwd())('./lib/agent/local-device');
  const id = 'Bilibili.Bilibili';
  const row = `哔哩哔哩 ${id} 1.2.3 winget`;
  assert.equal(parse(id, { code: 0, output: row }), '1.2.3');
  assert.equal(parse(id, { code: 0x8a150014, output: '' }), null);
  for (const output of ['foo 1.0', `${id} unknown`, `${row}\n${row}`, `${id} 1.2…`]) assert.throws(() => parse(id, { code: 0, output }));
  assert.throws(() => parse(id, { code: 2, output: row }));
  assert.throws(() => app.setToolApprovalPolicy('native:device_install', 'always_allow'));
});

test('full access does not override an explicit device-install block', async () => {
  const actions = [];
  app.setToolApprovalPolicy('native:device_install', 'block');
  try {
    const response = await app.runDeviceTurn(install, {
      runId: 'device-install-explicit-block',
      signal,
      binding: local,
      approvalPolicy: 'full',
      port: {
        inspect: async () => { actions.push('inspect'); return { installed: null, available: '1.0' }; },
        install: async () => { actions.push('install'); return 'completed'; },
      },
    });
    assert.equal(response.ok, true);
    assert.equal(response.verificationGap, 'tool_incomplete');
    assert.deepEqual(actions, []);
  } finally {
    app.setToolApprovalPolicy('native:device_install', 'ask');
  }
});

test('full access repairs a missing WinGet client once, revalidates the source, then installs the exact package', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const commands = [];
  let packageManagerAvailable = false;
  let repairCalls = 0;
  let installed = false;
  const source = JSON.stringify({ Name: 'winget', Arg: 'https://cdn.winget.microsoft.com/cache',
    Type: 'Microsoft.PreIndexed.Package', Identifier: 'Microsoft.Winget.Source_8wekyb3d8bbwe' });
  const port = createLocalDevicePort({
    platform: 'win32',
    repairWingetPackageManager: async receivedSignal => {
      assert.equal(receivedSignal, signal);
      repairCalls += 1;
      packageManagerAvailable = true;
    },
    runWinget: async args => {
      commands.push(args[0]);
      if (!packageManagerAvailable) throw new Error('WINGET_UNAVAILABLE');
      if (args[0] === 'source') return { code: 0, output: source };
      if (args[0] === 'list') return installed
        ? { code: 0, output: 'Bilibili.Bilibili 1.0' }
        : { code: 0x8a150014, output: '' };
      if (args[0] === 'search') return { code: 0, output: wingetSearchOutput('哔哩哔哩', 'Bilibili.Bilibili', '1.0') };
      if (args[0] === 'install') { installed = true; return { code: 0, output: '' }; }
      assert.fail('Unexpected WinGet command: ' + args.join(' '));
    },
  });
  const response = await app.runDeviceTurn(install, {
    runId: 'device-repair-winget',
    signal,
    binding: local,
    approvalPolicy: 'full',
    port,
  });
  assert.equal(repairCalls, 1);
  assert.equal(installed, true);
  assert.equal(response.ok, true);
  assert.match(response.message, /已从本机重新读取并核实 哔哩哔哩 1\.0/u);
  assert.equal(commands[0], 'source');
  assert.equal(commands[1], 'source', 'the source must be verified immediately after repair');
  assert.equal(commands.includes('install'), true);
});

test('Linux APT installs an exact configured package version and verifies it from the host after install', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const calls = [];
  let installed = false;
  const version = '1:8.5.0-1ubuntu1';
  const runApt = async (command, args, receivedSignal) => {
    assert.equal(receivedSignal, signal);
    calls.push({ command, args });
    if (args[0] === '--version') return { code: 0, output: command + ' 2.0' };
    if (command === 'apt-cache' && args[0] === 'policy') return { code: 0,
      output: `curl:\n  Installed: ${installed ? version : '(none)'}\n  Candidate: ${version}\n` };
    if (command === 'apt-get' && args[0] === 'install') { installed = true; return { code: 0, output: 'installed' }; }
    assert.fail('Unexpected APT command: ' + command + ' ' + args.join(' '));
  };
  const port = createLocalDevicePort({ platform: 'linux', runApt });
  const response = await app.runDeviceTurn(select('安装 curl'), {
    runId: 'device-install-linux-apt', signal, binding: local, approvalPolicy: 'full', port,
  });
  assert.equal(port.packageManager, 'apt');
  assert.equal(installed, true);
  assert.equal(response.ok, true);
  assert.match(response.message, /已从本机重新读取并核实 curl 1:8\.5\.0-1ubuntu1/u);
  assert.equal(calls.filter(call => call.command === 'apt-get' && call.args[0] === 'install').length, 1);
  assert.deepEqual(calls.find(call => call.command === 'apt-get' && call.args[0] === 'install')?.args,
    ['install', '--assume-yes', '--no-install-recommends', '--no-upgrade', '--no-remove', 'curl=1:8.5.0-1ubuntu1']);
});

test('Linux APT refuses to install a package when the configured source has no candidate', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const calls = [];
  const port = createLocalDevicePort({ platform: 'linux', runApt: async (command, args) => {
    calls.push({ command, args });
    if (args[0] === '--version') return { code: 0, output: command + ' 2.0' };
    if (command === 'apt-cache' && args[0] === 'policy') return { code: 0, output: 'not-a-package:\n  Installed: (none)\n  Candidate: (none)\n' };
    assert.fail('APT must not invoke apt-get install for a package without a source candidate');
  } });
  const response = await app.runDeviceTurn(select('安装 not-a-package'), {
    runId: 'device-install-linux-apt-missing', signal, binding: local, approvalPolicy: 'full', port,
  });
  assert.equal(response.verificationGap, 'tool_incomplete');
  assert.match(response.message, /没有找到名称完全匹配/u);
  assert.equal(calls.some(call => call.command === 'apt-get' && call.args[0] === 'install'), false);
});

test('Linux APT downloads one verified .deb into the local deliverable directory without installing it', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const calls = [];
  const version = '1:8.5.0-1ubuntu1';
  const bytes = Buffer.from('mock deb package');
  const projectDirectory = path.join(data, 'apt-download-project');
  await mkdir(projectDirectory, { recursive: true });
  const steps = [];
  const port = createLocalDevicePort({ platform: 'linux', homeDirectory: data, runApt: async (command, args, receivedSignal, timeout, cwd) => {
    assert.equal(receivedSignal, signal);
    calls.push({ command, args, timeout, cwd });
    if (args[0] === '--version') return { code: 0, output: command + ' 2.0' };
    if (command === 'apt-cache' && args[0] === 'policy') return { code: 0,
      output: `curl:\n  Installed: (none)\n  Candidate: ${version}\n` };
    if (command === 'apt-get' && args[0] === 'download') {
      assert.equal(typeof cwd, 'string');
      await writeFile(path.join(cwd, 'curl_8.5.0-1ubuntu1_amd64.deb'), bytes);
      return { code: 0, output: 'downloaded' };
    }
    assert.fail('APT download must not install software: ' + command + ' ' + args.join(' '));
  } });
  const directReceipt = await port.download('curl', undefined, signal, 'project', projectDirectory);
  assert.equal(directReceipt.status, 'completed', JSON.stringify(directReceipt));
  const response = await app.runDeviceTurn(select('只下载 curl，不要安装'), {
    runId: 'device-download-linux-apt', signal, binding: local, approvalPolicy: 'full', port,
    projectDirectory, projectWritable: true, onStep: step => steps.push(step),
  });
  assert.equal(response.ok, true);
  assert.match(response.message, /已下载并核对 curl 当前版本/u, JSON.stringify(steps));
  assert.equal(response.files.length, 1);
  assert.equal(response.files[0].name, 'curl_8.5.0-1ubuntu1_amd64.deb');
  assert.equal(response.files[0].streamDownload, true);
  assert.equal(response.downloadedFiles[0].path.startsWith(path.join(projectDirectory, 'Downloads')), true);
  assert.equal(response.downloadedFiles[0].sha256, createHash('sha256').update(bytes).digest('hex'));
  const packageDownload = calls.find(call => call.command === 'apt-get' && call.args[0] === 'download');
  assert.deepEqual(packageDownload.args, ['download', 'curl=1:8.5.0-1ubuntu1']);
  assert.equal(calls.some(call => call.command === 'apt-get' && call.args[0] === 'install'), false);
});

test('Linux APT reports missing system elevation and does not replay an install', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const calls = [];
  const port = createLocalDevicePort({ platform: 'linux', runApt: async (command, args) => {
    calls.push({ command, args });
    if (args[0] === '--version') return { code: 0, output: command + ' 2.0' };
    if (command === 'apt-cache' && args[0] === 'policy') return { code: 0, output: 'curl:\n  Installed: (none)\n  Candidate: 8.5.0-1\n' };
    if (command === 'apt-get' && args[0] === 'install') throw new Error('APT_PRIVILEGE_REQUIRED');
    assert.fail('Unexpected APT command');
  } });
  const response = await app.runDeviceTurn(select('安装 curl'), {
    runId: 'device-install-linux-apt-no-elevation', signal, binding: local, approvalPolicy: 'full', port,
  });
  assert.equal(response.ok, false);
  assert.match(response.message, /系统管理员授权/u);
  assert.equal(calls.filter(call => call.command === 'apt-get' && call.args[0] === 'install').length, 1);
});

test('macOS Homebrew resolves and installs an exact Cask, then verifies the installed version', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const calls = [];
  let installed = false;
  const version = '1.2.3';
  const runBrew = async (args, receivedSignal) => {
    assert.equal(receivedSignal, signal);
    calls.push(args);
    if (args[0] === '--version') return { code: 0, output: 'Homebrew 4.5.0' };
    if (args[0] === 'update') return { code: 0, output: '' };
    if (args[0] === 'info') return { code: 0, output: JSON.stringify({
      formulae: [],
      casks: [{ token: 'google-chrome', tap: 'homebrew/cask', version, installed: installed ? version : null }],
    }) };
    if (args[0] === 'install') { installed = true; return { code: 0, output: 'installed' }; }
    assert.fail('Unexpected Homebrew command: ' + args.join(' '));
  };
  const port = createLocalDevicePort({ platform: 'darwin', runBrew });
  const response = await app.runDeviceTurn(select('安装 Chrome'), {
    runId: 'device-install-macos-homebrew', signal, binding: local, approvalPolicy: 'full', port,
  });
  assert.equal(port.packageManager, 'homebrew');
  assert.equal(installed, true);
  assert.equal(response.ok, true, JSON.stringify(response));
  assert.match(response.message, /已从本机重新读取并核实 Google Chrome 1\.2\.3/u);
  assert.equal(calls.filter(args => args[0] === 'install').length, 1);
  assert.deepEqual(calls.find(args => args[0] === 'install'), ['install', '--cask', 'google-chrome']);
  assert.equal(calls.some(args => args[0] === 'update'), true);
});

test('macOS Homebrew rejects a package from a third-party tap before install', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const calls = [];
  const port = createLocalDevicePort({ platform: 'darwin', runBrew: async args => {
    calls.push(args);
    if (args[0] === 'info') return { code: 0, output: JSON.stringify({
      formulae: [{ name: 'git', tap: 'untrusted/tools', versions: { stable: '2.1.0' }, installed: [] }],
      casks: [],
    }) };
    assert.fail('Untrusted source must stop before any install');
  } });
  await assert.rejects(port.resolvePackage('git', signal), /BREW_UNTRUSTED_SOURCE/u);
  assert.equal(calls.some(args => args[0] === 'install'), false);
});

test('macOS Homebrew can find an uncurated exact Cask by safe token and refuses formula/Cask ambiguity', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const calls = [];
  const port = createLocalDevicePort({ platform: 'darwin', runBrew: async args => {
    calls.push(args);
    const kind = args[2];
    const token = args[3];
    if (args[0] !== 'info') assert.fail('Only exact package discovery is expected');
    if (kind === '--formula' && token === 'docker-desktop') {
      return { code: 1, output: 'Error: No available formula with the name "docker-desktop".' };
    }
    if (token === 'docker-desktop') return { code: 0, output: JSON.stringify({
      formulae: [],
      casks: [{ token, tap: 'homebrew/cask', version: '4.40.0', installed: null }],
    }) };
    if (token === 'shared-tool' && kind === '--formula') return { code: 0, output: JSON.stringify({
      formulae: [{ name: token, tap: 'homebrew/core', versions: { stable: '1.0.0' }, installed: [] }],
      casks: [],
    }) };
    if (token === 'shared-tool' && kind === '--cask') return { code: 0, output: JSON.stringify({
      formulae: [],
      casks: [{ token, tap: 'homebrew/cask', version: '1.0.0', installed: null }],
    }) };
    return { code: 1, output: 'Error: No available cask with the name "' + token + '".' };
  } });
  const docker = await port.resolvePackage('Docker Desktop', signal);
  assert.deepEqual(docker, { matches: [{ packageId: 'brew.cask.docker-desktop', name: 'Docker Desktop (cask)' }], complete: true });
  const ambiguous = await port.resolvePackage('shared-tool', signal);
  assert.equal(ambiguous.matches.length, 2);
  assert.deepEqual(ambiguous.matches.map(item => item.packageId), ['brew.formula.shared-tool', 'brew.cask.shared-tool']);
  assert.equal(calls.filter(args => args[0] === 'info').length, 4);
});

test('macOS Homebrew downloads one SHA-checked Cask installer into the local deliverable directory', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const cacheDirectory = path.join(data, 'homebrew-cache');
  const installerPath = path.join(cacheDirectory, 'GoogleChrome-1.2.3.dmg');
  const bytes = Buffer.from('mock cask installer');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  await mkdir(cacheDirectory, { recursive: true });
  await writeFile(installerPath, bytes);
  const calls = [];
  const runBrew = async (args, receivedSignal) => {
    assert.equal(receivedSignal, signal);
    calls.push(args);
    if (args[0] === '--version') return { code: 0, output: 'Homebrew 4.5.0' };
    if (args[0] === 'update') return { code: 0, output: '' };
    if (args[0] === 'info') return { code: 0, output: JSON.stringify({
      formulae: [],
      casks: [{ token: 'google-chrome', tap: 'homebrew/cask', version: '1.2.3', sha256, installed: null }],
    }) };
    if (args[0] === 'fetch') return { code: 0, output: '' };
    if (args[0] === '--cache' && args.length === 1) return { code: 0, output: cacheDirectory };
    if (args[0] === '--cache' && args[1] === '--cask') return { code: 0, output: installerPath };
    assert.fail('Unexpected Homebrew command: ' + args.join(' '));
  };
  const port = createLocalDevicePort({ platform: 'darwin', homeDirectory: data, runBrew });
  const response = await app.runDeviceTurn(select('下载 Chrome 安装包，暂时不要安装'), {
    runId: 'device-download-macos-homebrew', signal, binding: local, approvalPolicy: 'full', port,
  });
  assert.equal(response.ok, true, JSON.stringify(response));
  assert.equal(response.files.length, 1);
  assert.equal(response.files[0].name, 'GoogleChrome-1.2.3.dmg');
  assert.equal(response.files[0].streamDownload, true);
  assert.equal(response.downloadedFiles[0].path.endsWith('GoogleChrome-1.2.3.dmg'), true);
  assert.equal(response.downloadedFiles[0].sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(response.files[0].downloadUrl, '/api/agent/download?path=' + encodeURIComponent(response.downloadedFiles[0].path));
  assert.deepEqual(calls.find(args => args[0] === 'fetch'), ['fetch', '--cask', '--force', '--quiet', 'google-chrome']);
});

test('macOS Homebrew rejects a Cask whose downloaded bytes do not match the official SHA-256', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const cacheDirectory = path.join(data, 'homebrew-cache-mismatch');
  const installerPath = path.join(cacheDirectory, 'GoogleChrome-1.2.3.dmg');
  await mkdir(cacheDirectory, { recursive: true });
  await writeFile(installerPath, Buffer.from('not the declared installer'));
  const runBrew = async args => {
    if (args[0] === 'info') return { code: 0, output: JSON.stringify({
      formulae: [],
      casks: [{ token: 'google-chrome', tap: 'homebrew/cask', version: '1.2.3', sha256: 'a'.repeat(64), installed: null }],
    }) };
    if (args[0] === 'fetch') return { code: 0, output: '' };
    if (args[0] === '--cache' && args.length === 1) return { code: 0, output: cacheDirectory };
    if (args[0] === '--cache' && args[1] === '--cask') return { code: 0, output: installerPath };
    assert.fail('Unexpected Homebrew command: ' + args.join(' '));
  };
  const port = createLocalDevicePort({ platform: 'darwin', homeDirectory: data, runBrew });
  const receipt = await port.download('Google.Chrome', undefined, signal);
  assert.equal(receipt.status, 'failed');
  assert.equal(receipt.files.length, 0);
  assert.equal(receipt.directory, '');
});

test('macOS Homebrew refuses to download a Cask without a verifiable SHA-256', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const commands = [];
  const port = createLocalDevicePort({ platform: 'darwin', homeDirectory: data, runBrew: async args => {
    commands.push(args);
    if (args[0] === 'info') return { code: 0, output: JSON.stringify({
      formulae: [],
      casks: [{ token: 'google-chrome', tap: 'homebrew/cask', version: '1.2.3', sha256: 'no_check', installed: null }],
    }) };
    assert.fail('A cask without a valid SHA-256 must not reach fetch');
  } });
  const receipt = await port.download('Google.Chrome', undefined, signal);
  assert.equal(receipt.status, 'unknown');
  assert.equal(receipt.files.length, 0);
  assert.equal(commands.some(args => args[0] === 'fetch'), false);
});

test('macOS Homebrew stops truthfully when the package manager is missing', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const port = createLocalDevicePort({ platform: 'darwin', runBrew: async () => ({ code: 1, output: 'not installed' }) });
  await assert.rejects(port.preparePackageManager(signal), /BREW_UNAVAILABLE/u);
});

test('macOS Homebrew bootstraps once when missing, verifies the new executable, then updates its index', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  let installed = false;
  let bootstrapCalls = 0;
  const commands = [];
  const port = createLocalDevicePort({
    platform: 'darwin',
    runBrew: async args => {
      commands.push(args);
      if (!installed) throw new Error('BREW_UNAVAILABLE');
      if (args[0] === '--version') return { code: 0, output: 'Homebrew 4.5.0' };
      if (args[0] === 'update') return { code: 0, output: '' };
      assert.fail('Unexpected Homebrew command: ' + args.join(' '));
    },
    installHomebrew: async () => { bootstrapCalls += 1; installed = true; },
  });
  await port.preparePackageManager(signal);
  assert.equal(bootstrapCalls, 1);
  assert.deepEqual(commands, [['--version'], ['--version'], ['update', '--quiet']]);
});

test('macOS Homebrew does not repeat a failed bootstrap', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  let bootstrapCalls = 0;
  const port = createLocalDevicePort({
    platform: 'darwin',
    runBrew: async () => { throw new Error('BREW_UNAVAILABLE'); },
    installHomebrew: async () => { bootstrapCalls += 1; throw new Error('BREW_PRIVILEGE_REQUIRED'); },
  });
  await assert.rejects(port.preparePackageManager(signal), /BREW_PRIVILEGE_REQUIRED/u);
  assert.equal(bootstrapCalls, 1);
});

test('a changed WinGet source is rejected without running the package-manager repair', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  let repairCalls = 0;
  const port = createLocalDevicePort({
    platform: 'win32',
    runWinget: async () => ({ code: 0, output: JSON.stringify({ Name: 'winget', Arg: 'https://untrusted.example/cache' }) }),
    repairWingetPackageManager: async () => { repairCalls += 1; },
  });
  await assert.rejects(port.preparePackageManager(signal), /WINGET_SOURCE_CHANGED/u);
  assert.equal(repairCalls, 0);
});

for (const scenario of ['success', 'reject', 'changed', 'already', 'concurrent', 'revoked', 'unknown', 'failed-but-installed', 'mismatch', 'failure', 'cancel', 'no-readback']) {
  test(`managed software request: ${scenario}`, async () => {
    const runId = 'device-install-' + scenario;
    const events = [];
    const controller = new AbortController();
    let reads = 0;
    const port = {
      async inspect(id) {
        assert.equal(id, install.packageId);
        events.push('read');
        reads++;
        if (reads === 3 && scenario === 'no-readback') throw new Error('private-install-detail');
        const installed = scenario === 'already' || reads === 3 && !['failure', 'mismatch'].includes(scenario);
        return { available: reads === 2 && scenario === 'changed' ? '2.0' : '1.0', installed: installed ? (scenario === 'mismatch' ? '2.0' : '1.0') : null };
      },
      async install(id, version) {
        assert.equal(id, install.packageId);
        assert.equal(version, '1.0');
        events.push('install');
        assert.equal((await app.readAgentAssistantRun(owner, runId)).run.state, 'executing_approval');
        if (scenario === 'cancel') controller.abort();
        return scenario === 'unknown' ? 'unknown' : ['failure', 'failed-but-installed'].includes(scenario) ? 'failed' : 'completed';
      },
    };
    await app.startAgentAssistantRun({ body: {}, signal }, runId, owner, async (_, execution) => result(await app.runDeviceTurn(install,
      { port, signal, binding: local, runId: execution.runId, onStep: execution.recordCommandStep })));
    const initial = await settled(runId);
    assert.deepEqual(events, ['read']);
    if (scenario === 'already') return assert.equal(initial.run.state, 'succeeded');
    assert.equal(initial.run.state, 'waiting_for_approval');
    assert.equal(initial.run.checkpoint.replay, 'manual');
    assert.equal(initial.result.approval.calls[0].operation.packageId, install.packageId);
    assert.doesNotMatch(JSON.stringify(initial), /session-one|localhost|binding/);
    const id = initial.result.approval.id;
    const request = { id, action: scenario === 'reject' ? 'reject' : 'approve', signal: controller.signal, owner, admin: true, local };
    const restarted = scenario === 'success' ? modules() : app;
    const decide = input => restarted.resumeAssistantApproval(input, port);
    assert.equal((await decide({ ...request, local: null })).status, 403);
    assert.equal((await decide({ ...request, owner: 'other' })).status, 409);
    assert.ok(app.readApproval(id));
    if (scenario === 'revoked') app.setToolApprovalPolicy('native:device_install', 'block');
    try {
      const attempts = await Promise.all([decide(request), ...(scenario === 'concurrent' ? [decide(request)] : [])]);
      assert.equal(attempts.filter(v => v.status === 200).length, 1);
      assert.equal((await decide(request)).status, 404);
      const done = await restarted.readAgentAssistantRun(owner, runId);
      assert.equal(done.run.state, scenario === 'reject' ? 'cancelled'
        : ['success', 'concurrent', 'unknown', 'failed-but-installed'].includes(scenario) ? 'succeeded' : 'failed');
      assert.equal(done.result.approval, undefined);
      assert.doesNotMatch(JSON.stringify(done), /private-install-detail/);
      assert.equal(events.filter(v => v === 'install').length, ['reject', 'changed', 'revoked'].includes(scenario) ? 0 : 1);
      if (done.run.state === 'succeeded') assert.deepEqual(events, ['read', 'read', 'install', 'read']);
    } finally { if (scenario === 'revoked') app.setToolApprovalPolicy('native:device_install', 'ask'); }
  });
}

test('durable approval transitions reject stale replies and expire without replaying', async () => {
  const payload = (id, time = 60_000) => ({ ok: true, needsApproval: true, approval: { id, expiresAt: Date.now() + time } });
  const runId = 'chained-approvals';
  await app.startAgentAssistantRun({ body: {}, signal }, runId, owner, async () => result(payload('first')));
  await settled(runId);
  const complete = await app.beginAssistantApproval(owner, runId, 'first');
  await complete(200, payload('second'), []);
  await assert.rejects(complete(200, { ok: true }, []));
  assert.equal((await settled(runId)).result.approval.id, 'second');
  const second = await app.beginAssistantApproval(owner, runId, 'second');
  await second(200, payload('third', -1), []);
  assert.equal((await settled(runId)).run.state, 'failed');
  assert.equal(await app.beginAssistantApproval(owner, runId, 'third'), null);
});

test('settling the final approval clears the earlier verification gap and counts multiple observed tools', async () => {
  const pending = id => ({ ok: true, needsApproval: true, approval: { id, expiresAt: Date.now() + 60_000 } });
  const runId = 'retested-approval';
  const completed = { stage: 'thinking', message: 'prepared', status: 'completed' };
  await app.startAgentAssistantRun({ body: {}, signal }, runId, owner, async () => result({ ...pending('initial'),
    progressSteps: [completed, { stage: 'tool', message: 'approval', status: 'waiting' }] }));
  await settled(runId);
  const first = await app.beginAssistantApproval(owner, runId, 'initial');
  await first(200, { ...pending('recheck'), verificationGap: 'retest', ok: false }, []);
  assert.equal((await settled(runId)).run.state, 'waiting_for_approval');
  const last = await app.beginAssistantApproval(owner, runId, 'recheck');
  await last(200, { ok: true, mcpTools: [{ ok: true }, { ok: true }] }, []);
  const final = await settled(runId);
  assert.equal(final.run.state, 'succeeded');
  assert.deepEqual(final.result.progressSteps, [completed]);
  assert.equal(final.run.completedToolCalls, 3);
  assert.equal(final.result.verificationGap, undefined);
});

test('Windows inventory deduplicates Unicode names, reads local versions offline and propagates failures', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const entries = [{ name: '中文\t工具', version: '1' }, { name: '中文 工具', version: '2' }, { name: 'QQ', version: '9.8' }, { name: 'ｑｑ', version: '9.8' }];
  const port = createLocalDevicePort({ platform: 'win32', runWinget: async () => assert.fail('Local reads must not contact WinGet'),
    readWindows: async (kind, receivedSignal) => { assert.equal(kind, 'inventory'); assert.equal(receivedSignal, signal); return entries; } });
  assert.deepEqual(new Set(await port.applications(signal)), new Set(['QQ', '中文 工具']));
  assert.deepEqual(await port.inspect('Tencent.QQ.NT', signal), { installed: '9.8', available: null });
  assert.deepEqual(await port.inspect('Google.Chrome', signal), { installed: null, available: null });
  entries.push({ name: 'QQ', version: '9.9' });
  await assert.rejects(port.inspect('Tencent.QQ.NT', signal), /LOCAL_VERSION_UNCONFIRMED/);
  for (const readWindows of [async () => null, async () => [{ name: 48 }], async () => { throw new Error('private-detail'); }]) {
    const failed = createLocalDevicePort({ platform: 'win32', readWindows });
    const result = await app.runDeviceTurn(select('我电脑上装了哪些软件'), { runId: 'inventory-error', port: failed, signal, binding: local });
    assert.equal(result.verificationGap, 'tool_incomplete');
    assert.doesNotMatch(JSON.stringify(result), /共 0 项|private-detail/);
  }
});

test('WinGet only downloads into a verified redirected desktop and never falls back to a different folder', async () => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const desktop = path.join(data, '测试桌面');
  await mkdir(desktop);
  let destination = desktop;
  const commands = [];
  const bytes = Buffer.from('synthetic QQ file');
  const port = createLocalDevicePort({ platform: 'win32', homeDirectory: data, readWindows: async kind => {
    assert.equal(kind, 'desktop'); return destination;
  }, runWinget: async args => {
    commands.push(args[0]);
    if (args[0] === 'source') return { code: 0, output: JSON.stringify({ Name: 'winget', Arg: 'https://cdn.winget.microsoft.com/cache',
      Type: 'Microsoft.PreIndexed.Package', Identifier: 'Microsoft.Winget.Source_8wekyb3d8bbwe' }) };
    if (args[0] === 'search') return { code: 0, output: wingetSearchOutput('QQ', 'Tencent.QQ.NT', '9.9.9') };
    assert.equal(args[0], 'download');
    const folder = args[args.indexOf('--download-directory') + 1];
    await writeFile(path.join(folder, 'QQ.exe'), bytes);
    return { code: 0, output: '' };
  } });
  const request = select('帮我下载 QQ 的安装程序包，放到桌面。');
  const response = await app.runDeviceTurn(request, { port, signal, binding: local, runId: 'desktop-download' });
  assert.deepEqual(commands, ['source', 'download'], 'curated package IDs skip the separate search and version lookup');
  const [file] = response.downloadedFiles;
  assert.equal(path.dirname(path.dirname(file.path)), path.join(desktop, 'SANMAO.AI'));
  assert.equal(file.sha256, createHash('sha256').update(bytes).digest('hex'));
  for (destination of ['', '../wherever', path.parse(desktop).root, '\\\\host\\share', path.join(data, 'absent'), file.path]) {
    await assert.rejects(port.download('Tencent.QQ.NT', '9.9.9', signal, 'desktop'));
  }
  assert.equal(commands.filter(command => command === 'download').length, 1);
});

test('software package downloads can land in the writable project folder', async t => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const projectDirectory = path.join(data, 'selected-project-download');
  await mkdir(projectDirectory);
  t.after(() => rm(projectDirectory, { recursive: true, force: true }));
  const bytes = Buffer.from('synthetic project-local installer');
  let outputDirectory;
  const port = createLocalDevicePort({
    platform: 'win32',
    homeDirectory: data,
    runWinget: async args => {
      assert.notEqual(args[0], 'search', 'a curated package download must not stall on a separate package search');
      if (args[0] === 'source') return { code: 0, output: JSON.stringify({
        Name: 'winget', Arg: 'https://cdn.winget.microsoft.com/cache',
        Type: 'Microsoft.PreIndexed.Package', Identifier: 'Microsoft.Winget.Source_8wekyb3d8bbwe',
      }) };
      assert.equal(args[0], 'download');
      outputDirectory = args[args.indexOf('--download-directory') + 1];
      await writeFile(path.join(outputDirectory, 'QQSetup.exe'), bytes);
      return { code: 0, output: '' };
    },
  });
  const response = await app.runDeviceTurn(select('下载 QQ 桌面版程序'), {
    runId: 'project-package-download', signal, binding: local, port,
    projectDirectory, projectWritable: true,
  });
  assert.equal(response.ok, true);
  assert.ok(outputDirectory.startsWith(path.join(projectDirectory, 'Downloads') + path.sep));
  assert.deepEqual(await readFile(response.downloadedFiles[0].path), bytes);
});

test('project download target rejects a Downloads symlink that escapes the authorized folder', async t => {
  const { createLocalDevicePort } = make(process.cwd())('./lib/agent/local-device');
  const projectDirectory = path.join(data, 'project-with-download-link');
  const outside = path.join(data, 'outside-project');
  await mkdir(projectDirectory);
  await mkdir(outside);
  t.after(() => Promise.all([
    rm(projectDirectory, { recursive: true, force: true }),
    rm(outside, { recursive: true, force: true }),
  ]));
  await (await import('node:fs/promises')).symlink(outside, path.join(projectDirectory, 'Downloads'), 'junction');
  const port = createLocalDevicePort({ platform: 'win32', homeDirectory: data,
    runWinget: async () => assert.fail('unsafe destination must be rejected before WinGet') });
  await assert.rejects(port.download('Tencent.QQ.NT', '9.9.9', signal, 'project', projectDirectory), /PROJECT_DOWNLOAD_DIRECTORY_UNSAFE/u);
});
