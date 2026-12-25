import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildMcpModule, buildToolsModule } from './tools-build.mjs';

const mcp = await buildMcpModule();
const tools = await buildToolsModule();

const GATING = { fileGeneration: false, deliveryRequest: false, skillsEnabled: false, imageAllowed: false, mcpAdmin: false };
const tempDir = () => mkdtempSync(path.join(os.tmpdir(), 'sanmao-runtime-'));

test('本地运行时管理只接受显式动作，安装不在对话动作中', async () => {
  assert.equal(mcp.isMcpRuntimeAction('runtime_install'), false);
  assert.equal(mcp.isMcpRuntimeAction('runtime_status'), true);
  const dir = tempDir();
  await assert.rejects(() => mcp.runMcpRuntimeAction('runtime_install', { dataDir: dir }), /不支持的运行时动作/);
});

test('runtime_status 是只读的，能报出本机运行时的安装与运行状态', async () => {
  const dir = tempDir();
  try {
    const outcome = await mcp.runMcpRuntimeAction('runtime_status', { dataDir: dir });
    assert.equal(outcome.readOnly, true);
    assert.equal(outcome.result.ok, true);
    const runtime = outcome.result.runtimes.find((item) => item.id === 'playwright');
    assert.ok(runtime);
    assert.equal(runtime.id, 'playwright');
    assert.equal(runtime.installed, false);
    assert.equal(runtime.running, false);
    assert.ok(String(outcome.result.note).includes('面板'), '要告诉用户安装只能去面板点');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('桌面任务在 Windows 首次使用时自动安装并启动固定的本机运行时', async () => {
  const dir = tempDir();
  const calls = [];
  try {
    const result = await mcp.prepareAgentDesktopRuntime({ dataDir: dir }, {
      platform: 'win32',
      isAvailable: (entry) => entry.id === 'windows-mcp',
      isInstalled: () => false,
      install: async (id, options) => { calls.push(['install', id, options.dataDir]); },
      start: async (id, options) => { calls.push(['start', id, options.dataDir]); },
    });
    assert.deepEqual(result, { state: 'ready', installedNow: true, catalogId: 'windows-mcp' });
    assert.deepEqual(calls, [
      ['install', 'windows-mcp', dir],
      ['start', 'windows-mcp', dir],
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('已安装的跨平台桌面运行时直接进入启动边界，未安装的运行时才下载', async () => {
  const calls = [];
  const dependencies = {
    isAvailable: () => true,
    isInstalled: () => true,
    install: async () => { calls.push('install'); },
    start: async () => { calls.push('start'); },
  };
  const ready = await mcp.prepareAgentDesktopRuntime({}, { ...dependencies, platform: 'win32' });
  assert.deepEqual(ready, { state: 'ready', installedNow: false, catalogId: 'windows-mcp' });
  const linux = await mcp.prepareAgentDesktopRuntime({}, { ...dependencies, platform: 'linux' });
  assert.deepEqual(linux, { state: 'ready', installedNow: false, catalogId: 'computer-use' });
  const macOS = await mcp.prepareAgentDesktopRuntime({}, { ...dependencies, platform: 'darwin' });
  assert.deepEqual(macOS, { state: 'ready', installedNow: false, catalogId: 'computer-use' });
  assert.deepEqual(calls, ['start', 'start', 'start']);
  const unsupported = await mcp.prepareAgentDesktopRuntime({}, { ...dependencies, platform: 'freebsd' });
  assert.equal(unsupported.state, 'unsupported');
  assert.match(unsupported.reason, /freebsd/);
  assert.deepEqual(calls, ['start', 'start', 'start'], 'unsupported platforms must not start another OS runtime');
});

test('Linux 桌面依赖按已识别发行版选择固定包，并通过 pkexec 自动补齐后复查', async () => {
  const plan = mcp.linuxDesktopPackagePlan('ID=ubuntu\nID_LIKE="debian"\n', ['apt-get']);
  assert.equal(plan.manager, 'apt-get');
  assert.ok(plan.packages.includes('xdotool'));
  assert.ok(plan.packages.includes('gir1.2-atspi-2.0'));
  const fedora = mcp.linuxDesktopPackagePlan('ID=fedora\n', ['dnf']);
  assert.ok(fedora.packages.includes('xwininfo'));
  const arch = mcp.linuxDesktopPackagePlan('ID=arch\n', ['pacman']);
  assert.ok(arch.packages.includes('xorg-xwininfo'));
  assert.equal(mcp.linuxDesktopPackagePlan('ID=unknown\n', ['apt-get']), null);

  const commands = [];
  const logs = [];
  let inspections = 0;
  const result = await mcp.ensureLinuxDesktopDependencies({ onLog: (message) => logs.push(message) }, {
    platform: 'linux',
    env: { DISPLAY: ':0', PATH: '/usr/bin' },
    uid: 1000,
    osRelease: 'ID=ubuntu\nID_LIKE=debian\n',
    findExecutable: (name) => ({ 'apt-get': '/usr/bin/apt-get', pkexec: '/usr/bin/pkexec' })[name] || null,
    inspect: async () => ++inspections === 1 ? ['xdotool', 'AT-SPI2'] : [],
    runCommand: async (command, args) => { commands.push([command, [...args]]); return { stdout: '', stderr: '' }; },
  });

  assert.deepEqual(result, { repaired: true, missing: ['xdotool', 'AT-SPI2'] });
  assert.deepEqual(commands, [
    ['/usr/bin/pkexec', ['/usr/bin/apt-get', 'update']],
    ['/usr/bin/pkexec', ['/usr/bin/apt-get', 'install', '-y', '--no-install-recommends', ...plan.packages]],
  ]);
  assert.ok(logs.some((message) => message.includes('自动补齐')));
  assert.ok(logs.some((message) => message.includes('复查通过')));
});

test('Linux 桌面依赖缺少图形会话或无法匹配发行版时不猜包、不执行安装', async () => {
  let commands = 0;
  await assert.rejects(() => mcp.ensureLinuxDesktopDependencies({}, {
    platform: 'linux', env: { PATH: '/usr/bin' }, uid: null, inspect: async () => ['xdotool'],
  }), /没有找到 DISPLAY/);
  await assert.rejects(() => mcp.ensureLinuxDesktopDependencies({}, {
    platform: 'linux', env: { DISPLAY: ':0', PATH: '/usr/bin' }, osRelease: 'ID=unknown',
    inspect: async () => ['xdotool'], findExecutable: () => '/usr/bin/apt-get',
    runCommand: async () => { commands += 1; return { stdout: '', stderr: '' }; },
  }), /没有受支持的自动修复方案/);
  assert.equal(commands, 0);
});

test('Linux MCP 启动前会运行依赖修复，并把运行日志放进实际服务状态', async () => {
  const dir = tempDir();
  const calls = [];
  try {
    const status = await mcp.startCatalogServer('computer-use', { dataDir: dir }, {
      platform: 'linux',
      isAvailable: () => true,
      isInstalled: () => true,
      isRunning: () => false,
      repairLinuxDesktop: async ({ signal, onLog }) => {
        assert.ok(signal instanceof AbortSignal);
        calls.push('repair');
        onLog('[桌面环境] 依赖已复查通过。\n');
      },
      listTools: async (config) => {
        assert.equal(config.catalogId, 'computer-use');
        calls.push('start');
        return [];
      },
    });
    assert.deepEqual(calls, ['repair', 'start']);
    assert.match(status.logTail, /依赖已复查通过/);
    assert.equal(status.error, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('用户没明确要求时，启动和关闭本地运行时都被拒绝', async () => {
  const dir = tempDir();
  try {
    await assert.rejects(
      () => mcp.runMcpRuntimeAction('runtime_start', { dataDir: dir, instruction: '帮我用浏览器查一下今天的新闻' }),
      /没有明确要求启动/,
    );
    await assert.rejects(
      () => mcp.runMcpRuntimeAction('runtime_stop', { dataDir: dir, instruction: '看看我 github 上的仓库' }),
      /没有明确要求关闭/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('已经明确要求、但还没安装时，让用户去面板点安装，而不是助手自己装', async () => {
  const dir = tempDir();
  try {
    await assert.rejects(
      () => mcp.runMcpRuntimeAction('runtime_start', { dataDir: dir, instruction: '帮我启动浏览器运行时' }),
      /还没安装/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('未知动作和未知条目都挡住，不给模型留拼错就执行的口子', async () => {
  await assert.rejects(() => mcp.runMcpRuntimeAction('runtime_install', {}), /不支持的运行时动作/);
  await assert.rejects(
    () => mcp.runMcpRuntimeAction('runtime_start', { id: 'not-a-real-entry', instruction: '启动浏览器运行时' }),
    /未知的本地服务/,
  );
  assert.equal(mcp.isMcpRuntimeAction('runtime_status'), true);
  assert.equal(mcp.isMcpRuntimeAction('install'), false);
});

test('「浏览器控制装了吗」这类问法会把管理工具下发给模型', () => {
  const names = (context) => tools.toolSchemasFor(context).map((tool) => tool.function.name);
  assert.equal(names(GATING).includes('mcp_manage'), false);
  assert.equal(names({ ...GATING, mcpAdmin: true }).includes('mcp_manage'), true);
});
