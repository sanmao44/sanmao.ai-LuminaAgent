import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { collectOfficePdfSources, parseOfficePdfRequest, selectOfficePdfSources } = load('./packages/agent-core/office-pdf');
const { officePdfSourcesForHistory } = load('./lib/agent/artifact-references');
const { isPreviewableChatFile, pdfChatFileUrl } = load('./lib/chat-file-preview');
const { resolveToolPolicy } = load('./lib/tools/policy');
const { createArtifactStore, generateDocumentArtifact } = load('./lib/artifacts/index');
const { ARTIFACT_MAX_BYTES } = load('./lib/artifacts/limits');
const { exportOfficeArtifactToPdf } = load('./lib/artifacts/office-pdf');
const { runLibreOfficeProcess } = load('./lib/artifacts/libreoffice-process');
const { ensureLibreOfficeExecutable, libreOfficeDownloadAsset } = load('./lib/artifacts/libreoffice-runtime');
const uuid = 'c4698a94-2029-4428-b603-305000b3a771';
const pdfBytes = Buffer.from('%PDF-1.7\nfixture\n%%EOF\n');
const processOk = { exitCode: 0, timedOut: false, startFailed: false, stdout: '', hasStderr: false };

test('LibreOffice bootstrap selects only the official stable asset for the current platform and architecture', () => {
  const html = [
    'https://download.documentfoundation.org/libreoffice/stable/26.8.3/win/x86_64/LibreOffice_26.8.3_Win_x86-64.msi',
    'https://download.documentfoundation.org/libreoffice/stable/26.8.3/mac/aarch64/LibreOffice_26.8.3_MacOS_aarch64.dmg',
    'https://download.documentfoundation.org/libreoffice/stable/26.8.3/deb/x86_64/LibreOffice_26.8.3_Linux_x86-64_deb.tar.gz',
    'https://attacker.invalid/libreoffice/stable/26.8.3/win/x86_64/LibreOffice.msi',
  ].join('\n');
  assert.deepEqual(libreOfficeDownloadAsset(html, 'win32', 'x64'), {
    url: 'https://download.documentfoundation.org/libreoffice/stable/26.8.3/win/x86_64/LibreOffice_26.8.3_Win_x86-64.msi',
    version: '26.8.3', archive: '.msi',
  });
  assert.equal(libreOfficeDownloadAsset(html, 'darwin', 'arm64').archive, '.dmg');
  assert.equal(libreOfficeDownloadAsset(html, 'linux', 'x64').archive, '.tar.gz');
  assert.equal(libreOfficeDownloadAsset(html, 'win32', 'ia32'), null);
});

test('LibreOffice bootstrap downloads the official package, verifies its digest, installs per user and probes it', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-libreoffice-runtime-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const packageBytes = Buffer.alloc(1_200_000, 42);
  const digest = createHash('sha256').update(packageBytes).digest('hex');
  const packageUrl = 'https://download.documentfoundation.org/libreoffice/stable/26.8.3/win/x86_64/LibreOffice_26.8.3_Win_x86-64.msi';
  const page = `<a href="${packageUrl}">Windows x64</a>`;
  const mirrorPage = `<li><span class="mirrorbrain-label">Size:</span> 1M (${packageBytes.length.toLocaleString('en-US')} bytes)</li><li><span class="mirrorbrain-label"><a href="${packageUrl}.sha256">SHA-256 Hash</a>:</span> <tt>${digest}</tt></li>`;
  const fetchCalls = [];
  const fetchImpl = async (url) => {
    fetchCalls.push(String(url));
    if (String(url) === 'https://www.libreoffice.org/download/') return new Response(page);
    if (String(url) === `${packageUrl}.mirrorlist`) return new Response(mirrorPage);
    if (String(url) === packageUrl) return new Response(packageBytes);
    throw new Error('Unexpected download URL');
  };
  const runProcess = async (command, args) => {
    if (args[0] === '--version') return { code: 0, stdout: 'LibreOffice 26.8.3.1', stderr: '' };
    const target = args.find((item) => item.startsWith('TARGETDIR='))?.slice('TARGETDIR='.length);
    assert.ok(target, `unexpected installer command ${command}`);
    await mkdir(path.join(target, 'program'), { recursive: true });
    await writeFile(path.join(target, 'program', 'soffice.com'), 'fixture');
    return { code: 0, stdout: '', stderr: '' };
  };
  const progress = [];
  const executable = await ensureLibreOfficeExecutable({
    signal: new AbortController().signal,
    platform: 'win32',
    arch: 'x64',
    dataDir,
    fetchImpl,
    runProcess,
    onProgress: (item) => progress.push(item),
  });
  assert.equal(executable, path.join(dataDir, 'tools', 'libreoffice', '26.8.3', 'program', 'soffice.com'));
  assert.equal((await readFile(executable, 'utf8')), 'fixture');
  assert.deepEqual(fetchCalls, ['https://www.libreoffice.org/download/', `${packageUrl}.mirrorlist`, packageUrl]);
  assert.deepEqual(progress.map((item) => item.stage), ['downloading', 'installing']);
  assert.ok(progress[0].downloadedBytes > 0);
});

test('只匹配明确的 Office 转 PDF 命令，文件卡片选择不依赖模型上下文', () => {
  for (const [text, target] of [
    ['把刚才的 PPT 转成 PDF', '刚才的 ppt'],
    ['请把《季度汇报.pptx》导出为 PDF。', '季度汇报.pptx'],
    ['导出 PDF', ''],
    ['将预算.xlsx另存为 PDF 格式', '预算.xlsx'],
    ['convert the Excel to PDF', 'the excel'],
  ]) assert.deepEqual(parseOfficePdfRequest(text), { target }, text);
  for (const text of ['如何导出 PDF', '这个 PPT 能导出 PDF 吗？', '先别导出 PDF', '我已经把 PPT 转成 PDF', '把 PPT 转成 PDF 了', '生成一份 PDF 报告', '把 PPT 转成 PDF 后发给客户', '说明这条指令：把 PPT 转成 PDF', '请解释下面的指令\n把 PPT 转成 PDF']) {
    assert.equal(parseOfficePdfRequest(text), null, text);
  }
  const original = { name: '汇报.pptx', artifactId: uuid };
  const other = { name: '计划.docx', artifactId: 'c4698a94-2029-4428-b603-305000b3a772' };
  const messages = [
    { files: [{ ...original, content: 'never transmitted', downloadUrl: 'ignored' }] },
    ...Array.from({ length: 18 }, () => ({ content: '其它对话' })),
    { files: [other, { ...other }, { ...original, artifactId: '../not-an-id' }] },
  ];
  const sources = officePdfSourcesForHistory(messages);
  assert.deepEqual(sources, [other, original]);
  assert.deepEqual(selectOfficePdfSources('刚才的 PPT', sources), [original]);
  assert.deepEqual(selectOfficePdfSources('《计划.docx》', sources), [other]);
  assert.deepEqual(selectOfficePdfSources('其它文件', sources), []);
  assert.deepEqual(collectOfficePdfSources([{ ...other, name: 'a/计划.docx' }]), []);
  assert.equal(resolveToolPolicy('office_pdf_export', { fileGeneration: true, deliveryRequest: true }).allowed, false);
});

test('PDF only gets a same-origin artifact preview, independent of card URL', () => {
  const file = { artifactId: uuid, name: '计划.pdf', mimeType: 'application/pdf', downloadUrl: 'https://example.invalid/elsewhere' };
  assert.equal(isPreviewableChatFile(file), true);
  assert.equal(pdfChatFileUrl(file, true), `/api/artifacts/${uuid}?inline=1`);
  assert.equal(pdfChatFileUrl(file), `/api/artifacts/${uuid}`);
  assert.equal(pdfChatFileUrl({ ...file, artifactId: '..' }, true), '');
  assert.equal(pdfChatFileUrl({ ...file, mimeType: 'text/html' }, true), '');
});

async function conversionFixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-pdf-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const tempRoot = path.join(root, 'work');
  await mkdir(tempRoot);
  const store = createArtifactStore({ root: path.join(root, 'artifacts'), cleanup: false });
  const { artifact } = await generateDocumentArtifact({ filename: '中文测试.docx', markdown: '# 中文测试\n\n真实内容。' }, store);
  const input = { artifactId: artifact.id };
  const executable = path.join(root, process.platform === 'win32' ? 'soffice.com' : 'soffice');
  await writeFile(executable, 'fake', { mode: 0o700 });
  return { root, store, input, tempRoot, executable, env: { SANMAO_LIBREOFFICE_PATH: executable, TEST_PROVIDER_SECRET: 'fixture value' } };
}

test('export runs a fixed headless conversion, then persists a separate PDF without altering the source', async (t) => {
  const { store, input, executable, tempRoot, env } = await conversionFixture(t);
  const stored = await store.read(input.artifactId);
  const original = await readFile(stored.filePath);
  const calls = [];
  const runner = async (command, args, options) => {
    calls.push(args);
    assert.equal(command, executable);
    assert.equal(options.env.TEST_PROVIDER_SECRET, undefined);
    assert.equal(path.dirname(options.cwd), tempRoot);
    if (args[0] === '--version') return { ...processOk, stdout: 'LibreOffice 26.8.3.1 build' };
    assert.ok(args.includes('--headless'));
    assert.equal(args[args.indexOf('--convert-to') + 1], 'pdf');
    const profile = fileURLToPath(args.find((arg) => arg.startsWith('-env:UserInstallation=')).split('=')[1]);
    assert.equal(path.dirname(profile), options.cwd);
    assert.match(await readFile(path.join(profile, 'user', 'registrymodifications.xcu'), 'utf8'), /DisableMacrosExecution.*<value>true<\/value>/);
    assert.deepEqual(await readFile(args.at(-1)), original);
    await writeFile(path.join(args[args.indexOf('--outdir') + 1], 'source.pdf'), pdfBytes);
    return processOk;
  };
  const result = await exportOfficeArtifactToPdf(input, new AbortController().signal, { store, runner, tempRoot, env });
  assert.equal(result.ok, true);
  assert.equal(result.backend.version, '26.8.3.1');
  assert.notEqual(result.artifact.id, input.artifactId);
  assert.equal(result.artifact.name, '中文测试.pdf');
  assert.equal(result.artifact.mimeType, 'application/pdf');
  assert.deepEqual(await readFile((await store.read(result.artifact.id)).filePath), pdfBytes);
  assert.deepEqual(await readFile(stored.filePath), original);
  assert.equal(calls.length, 2);
  assert.deepEqual(await readdir(tempRoot), []);
});

test('conversion errors do not persist a PDF', async (t) => {
  const options = await conversionFixture(t);
  const { store, input, root, tempRoot, env } = options;
  for (const [description, runner, code, attemptEnv = env] of [
    ['missing engine', () => assert.fail('must not spawn'), 'CAPABILITY_MISSING', { SANMAO_LIBREOFFICE_PATH: path.join(root, 'does-not-exist.exe') }],
    ['start error', async () => ({ ...processOk, exitCode: null, startFailed: true }), 'PROCESS_START_FAILED'],
    ['timeout', async () => ({ ...processOk, exitCode: null, timedOut: true }), 'COMMAND_TIMEOUT'],
    ['non-zero exit', async () => ({ ...processOk, exitCode: 2 }), 'OFFICE_CONVERSION_FAILED'],
    ['missing PDF despite exit-zero', async () => processOk, 'OFFICE_OUTPUT_INVALID'],
    ['invalid PDF', async (_command, args) => {
      await writeFile(path.join(args[args.indexOf('--outdir') + 1], 'source.pdf'), '%PDF-1.7\ntruncated');
      return processOk;
    }, 'OFFICE_OUTPUT_INVALID'],
    ['oversized output', async (_command, args) => {
      const output = path.join(args[args.indexOf('--outdir') + 1], 'source.pdf');
      await writeFile(output, pdfBytes);
      await truncate(output, ARTIFACT_MAX_BYTES + 1);
      return processOk;
    }, 'OFFICE_OUTPUT_INVALID'],
  ]) {
    const result = await exportOfficeArtifactToPdf(input, new AbortController().signal, {
      store, runner, tempRoot, env: attemptEnv,
      ...(description === 'missing engine' ? { ensureExecutable: async () => { throw new Error('offline fixture'); } } : {}),
    });
    assert.equal(result.ok, false, description);
    assert.equal(result.errorCode, code, description);
    assert.deepEqual(await readdir(tempRoot), [], description);
    assert.equal((await store.usage()).files, 1, description);
  }

  const source = await store.read(input.artifactId);
  await truncate(source.filePath, ARTIFACT_MAX_BYTES + 1);
  const oversized = await exportOfficeArtifactToPdf(input, new AbortController().signal, { store, tempRoot, env, runner: () => assert.fail('must reject before running the engine') });
  assert.equal(oversized.errorCode, 'OFFICE_INPUT_INVALID');
});

test('a missing Office converter is prepared automatically before conversion', async (t) => {
  const { store, input, executable, tempRoot } = await conversionFixture(t);
  const dataDir = path.join(tempRoot, 'runtime-data');
  const progress = [];
  let installs = 0;
  const runner = async (command, args) => {
    assert.equal(command, executable);
    if (args[0] === '--version') return { ...processOk, stdout: 'LibreOffice 26.8.3.1 build' };
    await writeFile(path.join(args[args.indexOf('--outdir') + 1], 'source.pdf'), pdfBytes);
    return processOk;
  };
  const result = await exportOfficeArtifactToPdf(input, new AbortController().signal, {
    store, runner, tempRoot, env: { SANMAO_DATA_DIR: dataDir }, onProgress: (item) => progress.push(item),
    ensureExecutable: async ({ onProgress }) => {
      installs += 1;
      onProgress?.({ stage: 'downloading', downloadedBytes: 50, totalBytes: 100 });
      onProgress?.({ stage: 'installing' });
      return executable;
    },
  });
  assert.equal(result.ok, true);
  assert.equal(installs, 1);
  assert.deepEqual(progress.map((item) => item.stage), ['checking', 'downloading', 'installing', 'converting']);
});

test('cancelling during conversion or before a store write delivers nothing and clears the temp job', async (t) => {
  const { store, input, tempRoot, env } = await conversionFixture(t);
  const controller = new AbortController();
  const runner = async (_command, args) => {
    await writeFile(path.join(args[args.indexOf('--outdir') + 1], 'source.pdf'), pdfBytes);
    controller.abort(new Error('TEST_CANCELLED'));
    return processOk;
  };
  await assert.rejects(exportOfficeArtifactToPdf(input, controller.signal, { store, runner, tempRoot, env }), /TEST_CANCELLED/);
  await assert.rejects(store.save({ name: 'should-not-exist.pdf', kind: 'file', data: pdfBytes, signal: controller.signal }), /TEST_CANCELLED/);
  assert.equal((await store.usage()).files, 1);
  assert.deepEqual(await readdir(tempRoot), []);
});

test('process runner reports spawn failure, enforces timeouts and handles abort', async () => {
  const options = { cwd: os.tmpdir(), env: process.env, timeoutMs: 200, signal: new AbortController().signal };
  const missing = await runLibreOfficeProcess(path.join(os.tmpdir(), 'sanmao-unavailable-engine.exe'), [], options);
  assert.equal(missing.startFailed, true);
  const args = ['-e', 'setInterval(() => undefined, 1000)'];
  const timeout = await runLibreOfficeProcess(process.execPath, args, options);
  assert.equal(timeout.timedOut, true);
  const controller = new AbortController();
  const running = runLibreOfficeProcess(process.execPath, args, { ...options, timeoutMs: 10_000, signal: controller.signal });
  controller.abort(new Error('ABORT_TEST_PROCESS'));
  await assert.rejects(running, /ABORT_TEST_PROCESS/);
});
