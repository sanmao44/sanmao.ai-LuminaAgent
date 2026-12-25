import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { ensureJavaToolchain, findJavaToolchain, selectJavaToolchainAsset } = load('./lib/agent/java-toolchain-runtime');
const { javaInvocationFor, javaToolchainMissing, javaToolchainRequest } = load('./lib/agent/project-terminal-java');

function release(major = 21, options = {}) {
  const version = options.version || `${major}.0.10+7`;
  const filename = options.filename || `OpenJDK${major}U-jdk_x64_windows_hotspot_${version.replace('+', '_')}.zip`;
  return {
    vendor: 'eclipse',
    version: { major, openjdk_version: version },
    binary: {
      architecture: 'x64', os: 'windows', image_type: 'jdk', project: 'jdk',
      jvm_impl: 'hotspot', heap_size: 'normal',
      package: {
        name: filename, size: options.size || 8 * 1024 * 1024,
        checksum: options.checksum || 'a'.repeat(64),
        link: options.link || `https://github.com/adoptium/temurin${major}-binaries/releases/download/jdk-${version}/${filename}`,
      },
    },
  };
}

test('Java asset selection accepts only checksummed official target-specific JDK archives', () => {
  const archive = release();
  assert.equal(selectJavaToolchainAsset([archive], 'win32', 'x64')?.featureVersion, '21');
  assert.equal(selectJavaToolchainAsset([archive], 'win32', 'arm64'), null);
  assert.equal(selectJavaToolchainAsset([{ ...archive, vendor: 'other' }], 'win32', 'x64'), null);
  assert.equal(selectJavaToolchainAsset([release(21, { link: 'https://downloads.example.invalid/jdk.zip' })], 'win32', 'x64'), null);
  assert.equal(selectJavaToolchainAsset([release(21, { checksum: 'not-a-digest' })], 'win32', 'x64'), null);
});

test('Java requests honor project pins, parse legacy Gradle Java 8, and skip shell chains', async (t) => {
  const project = await mkdtemp(path.join(os.tmpdir(), 'sanmao-java-request-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  assert.deepEqual(javaInvocationFor('javac -version'), { commandName: 'javac' });
  assert.equal(javaToolchainMissing('java -version', "The term 'java' is not recognized as the name of a cmdlet"), true);
  assert.equal(javaToolchainMissing('javac -version', 'javac: command not found'), true);
  assert.equal(javaToolchainMissing('npm test', 'java: command not found'), false);
  assert.deepEqual(javaToolchainRequest(project, 'java -version'), {});

  await writeFile(path.join(project, '.java-version'), '17.0.9+9\n');
  assert.deepEqual(javaToolchainRequest(project, 'java -jar app.jar'), { featureVersion: '17' });
  await rm(path.join(project, '.java-version'));
  await writeFile(path.join(project, 'build.gradle.kts'), 'java { sourceCompatibility = JavaVersion.VERSION_1_8 }\n');
  assert.deepEqual(javaToolchainRequest(project, 'javac Main.java'), { featureVersion: '8' });
  assert.equal(javaToolchainRequest(project, 'java -version; echo done'), null, 'shell chains are not automatically replayed after bootstrap');
  await writeFile(path.join(project, 'pom.xml'), '<properties><maven.compiler.release>21</maven.compiler.release></properties>');
  assert.equal(javaToolchainRequest(project, 'java Main'), null, 'conflicting project runtime pins do not silently select a different JDK');
});

test('Java JDK installation verifies Adoptium metadata and archive hash, then reuses the private runtime', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-java-runtime-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const archive = Buffer.alloc(8 * 1024 * 1024, 37);
  const digest = createHash('sha256').update(archive).digest('hex');
  const selectedRelease = release(25, { checksum: digest });
  const fetchCalls = [];
  const fetchImpl = async (url) => {
    fetchCalls.push(String(url));
    if (String(url).endsWith('/v3/info/available_releases')) {
      return new Response(JSON.stringify({ most_recent_lts: 25, available_lts_releases: [8, 11, 17, 21, 25] }));
    }
    if (String(url).includes('/assets/latest/25/')) return new Response(JSON.stringify([selectedRelease]));
    return new Response(archive);
  };
  const processCalls = [];
  const runProcess = async (command, args) => {
    processCalls.push({ command, args });
    if (command === 'tar') {
      const extraction = args[args.indexOf('-C') + 1];
      const bin = path.join(extraction, 'jdk-25', 'bin');
      await mkdir(bin, { recursive: true });
      await writeFile(path.join(bin, 'java.exe'), 'verified JDK fixture');
      return { code: 0, stdout: '', stderr: '' };
    }
    if (args[0] === '-version') return { code: 0, stdout: 'openjdk 25.0.10 2026-10-15\n', stderr: '' };
    throw new Error(`Unexpected process: ${command} ${args.join(' ')}`);
  };
  const options = { signal: new AbortController().signal, dataDir, platform: 'win32', arch: 'x64', fetchImpl, runProcess };
  const progress = [];
  const installed = await ensureJavaToolchain({ ...options, onProgress: (item) => progress.push(item) });
  assert.equal(installed.featureVersion, '25');
  assert.match(installed.rootDirectory, /agent[\\/]toolchains[\\/]java[\\/]windows-x64[\\/]25-/u);
  assert.ok(progress.some((item) => item.stage === 'downloading'));
  assert.ok(processCalls.some((item) => item.command === 'tar'));
  assert.ok(fetchCalls.some((url) => url.includes('/assets/latest/25/')), 'unlocked projects choose the latest published LTS');
  const fetchedBeforeCacheRead = fetchCalls.length;
  const cached = await findJavaToolchain({ dataDir, platform: 'win32', arch: 'x64', runProcess });
  assert.equal(cached?.rootDirectory, installed.rootDirectory);
  await ensureJavaToolchain({ ...options, fetchImpl: async () => { throw new Error('verified cached JDK should not fetch again'); } });
  assert.equal(fetchCalls.length, fetchedBeforeCacheRead, 'a verified private JDK is reused without network access');
});

test('a Java archive checksum mismatch never reaches extraction or installation', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-java-bad-hash-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const archive = Buffer.alloc(8 * 1024 * 1024, 11);
  const fetchImpl = async (url) => String(url).endsWith('/v3/info/available_releases')
    ? new Response(JSON.stringify({ most_recent_lts: 21, available_lts_releases: [21] }))
    : String(url).includes('/assets/latest/21/')
      ? new Response(JSON.stringify([release(21, { checksum: '0'.repeat(64) })]))
      : new Response(archive);
  let processCount = 0;
  await assert.rejects(ensureJavaToolchain({
    signal: new AbortController().signal, dataDir, platform: 'win32', arch: 'x64', fetchImpl,
    runProcess: async () => { processCount += 1; return { code: 0, stdout: '', stderr: '' }; },
  }), /SHA-256 校验失败/u);
  assert.equal(processCount, 0);
});

test('project terminal installs missing Java once and replays the exact command in the sandbox', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-java-loop-'));
  const project = path.join(root, 'project');
  const dataDir = path.join(root, 'sanmao-data');
  await mkdir(project);
  t.after(() => rm(root, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  const commands = [];
  const receipts = [];
  let prepareOptions;
  const jdkRoot = path.join(dataDir, 'agent', 'toolchains', 'java', 'fixture', '21-21.0.10');
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project], getDataDirectory: () => dataDir,
    findJavaToolchain: async () => null,
    ensureJavaToolchain: async (options) => { prepareOptions = options; options.onProgress?.({ stage: 'verifying', version: '21.0.10' }); return { executable: path.join(jdkRoot, 'bin', 'java'), rootDirectory: jdkRoot, version: '21.0.10', featureVersion: '21' }; },
    runSandboxedCommand: async (request, options) => {
      commands.push(request);
      const missing = commands.length === 1;
      const stderr = missing ? 'java: command not found' : '';
      const state = missing ? 'failed' : 'succeeded';
      options.onProgress?.({ id: options.id, label: options.label, executable: 'OS sandbox', args: [request.command], directory: project,
        state, exitCode: missing ? 127 : 0, durationMs: 1, stdout: missing ? '' : 'openjdk 21.0.10', stderr, outputTruncated: false });
      return { id: options.id, label: options.label, executable: 'OS sandbox', args: [request.command], directory: project,
        state, exitCode: missing ? 127 : 0, durationMs: 1, stdout: missing ? '' : 'openjdk 21.0.10', stderr, outputTruncated: false, started: true };
    },
  });
  const result = await port.run({ directory: project, command: 'java -version' }, { receipt: { id: 'java-run', onStep: (step) => receipts.push(step) } });
  assert.equal(result.exitCode, 0, result.error);
  assert.equal(commands.length, 2);
  assert.equal(commands[1].command, commands[0].command);
  assert.equal(commands[1].javaToolchainRootDirectory, jdkRoot);
  assert.equal(prepareOptions.dataDir, dataDir);
  assert.ok(receipts.some((step) => step.label === '自动准备 Java JDK'));
});

test('read-only Java runs and chained shell commands do not bootstrap or replay a JDK install', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-terminal-java-boundaries-'));
  const project = path.join(root, 'project');
  await mkdir(project);
  t.after(() => rm(root, { recursive: true, force: true }));
  const { createProjectTerminalPort } = load('./lib/agent/project-terminal');
  let preparations = 0;
  const port = createProjectTerminalPort({
    listAuthorizedRoots: () => [project], findJavaToolchain: async () => null,
    ensureJavaToolchain: async () => { preparations += 1; throw new Error('must not install'); },
    runSandboxedCommand: async (request, options) => ({ id: options.id, label: options.label, executable: 'OS sandbox', args: [request.command],
      directory: project, state: 'failed', exitCode: 127, durationMs: 1, stdout: '', stderr: 'java: command not found', outputTruncated: false, started: true }),
  });
  await port.run({ directory: project, command: 'java -version' }, { readOnly: true });
  await port.run({ directory: project, command: 'java -version; echo after' });
  assert.equal(preparations, 0);
});

test('a project-pinned non-LTS Java release is installable and verified with the Java 8-compatible flag', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-java-pinned-runtime-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const archive = Buffer.alloc(8 * 1024 * 1024, 29);
  const digest = createHash('sha256').update(archive).digest('hex');
  const fetchCalls = [];
  const fetchImpl = async (url) => {
    fetchCalls.push(String(url));
    if (String(url).endsWith('/v3/info/available_releases')) {
      return new Response(JSON.stringify({ most_recent_lts: 25, available_lts_releases: [8, 11, 17, 21, 25] }));
    }
    if (String(url).includes('/assets/latest/20/')) return new Response(JSON.stringify([release(20, { checksum: digest })]));
    return new Response(archive);
  };
  const runProcess = async (command, args) => {
    if (command === 'tar') {
      const extraction = args[args.indexOf('-C') + 1];
      const bin = path.join(extraction, 'jdk-20', 'bin');
      await mkdir(bin, { recursive: true });
      await writeFile(path.join(bin, 'java.exe'), 'verified JDK fixture');
      return { code: 0, stdout: '', stderr: '' };
    }
    assert.deepEqual(args, ['-version'], 'the verification flag also works on Java 8');
    return { code: 0, stdout: 'openjdk version "20.0.2" 2024-07-16\n', stderr: '' };
  };
  const installed = await ensureJavaToolchain({ signal: new AbortController().signal, dataDir, platform: 'win32', arch: 'x64',
    requestedFeatureVersion: '20', fetchImpl, runProcess });
  assert.equal(installed.featureVersion, '20');
  assert.ok(fetchCalls.some((url) => url.includes('/assets/latest/20/')), 'the project pin selects its requested release');
});

test('Java 8 private runtimes pass version verification without confusing major 1 for major 8', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-java8-cache-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const home = path.join(dataDir, 'agent', 'toolchains', 'java', 'windows-x64', '8-8.0.432+6');
  await mkdir(path.join(home, 'bin'), { recursive: true });
  await writeFile(path.join(home, 'bin', 'java.exe'), 'verified Java 8 fixture');
  let args;
  const runtime = await findJavaToolchain({ dataDir, platform: 'win32', arch: 'x64', requestedFeatureVersion: '8',
    runProcess: async (_command, receivedArgs) => { args = receivedArgs; return { code: 0, stdout: 'java version "1.8.0_432"\n', stderr: '' }; } });
  assert.equal(runtime?.featureVersion, '8');
  assert.deepEqual(args, ['-version']);
});
