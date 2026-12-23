import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { ensureAgentFilesystemReady, readAgentFilesystemStatus } = createTsRequire(process.cwd())('./components/agent-project-filesystem');

const runtime = (overrides = {}) => ({
  id: 'filesystem', state: 'not_installed', installed: false, enabled: false,
  running: false, argsStale: false, error: null, ...overrides,
});

test('first project file enable installs the official connector, starts it, then confirms readiness', async () => {
  const calls = [];
  let status = runtime();
  const fetcher = async (_url, init = {}) => {
    if (init.method !== 'POST') return Response.json({ runtimes: [status] });
    const { action } = JSON.parse(init.body);
    calls.push(action);
    status = action === 'install'
      ? runtime({ state: 'installed', installed: true })
      : runtime({ state: 'running', installed: true, enabled: true, running: true });
    return Response.json({ ok: true, runtime: status, runtimes: [status] });
  };
  const progress = [];

  const ready = await ensureAgentFilesystemReady(fetcher, (message) => progress.push(message));

  assert.deepEqual(calls, ['install', 'start']);
  assert.equal(ready.running, true);
  assert.equal(ready.enabled, true);
  assert.deepEqual(progress, ['正在安装官方文件工具…', '正在连接当前项目…']);
});

test('an already-ready connector is reused without restarting it', async () => {
  const calls = [];
  const readyStatus = runtime({ state: 'running', installed: true, enabled: true, running: true });
  const fetcher = async (_url, init = {}) => {
    calls.push(init.method || 'GET');
    return Response.json({ runtimes: [readyStatus] });
  };

  const ready = await ensureAgentFilesystemReady(fetcher);

  assert.equal(ready.running, true);
  assert.deepEqual(calls, ['GET']);
});

test('a failed start never reports project file access as ready', async () => {
  const installed = runtime({ state: 'installed', installed: true });
  const fetcher = async (_url, init = {}) => init.method === 'POST'
    ? Response.json({ error: 'Filesystem启动失败：进程退出' }, { status: 400 })
    : Response.json({ runtimes: [installed] });

  await assert.rejects(ensureAgentFilesystemReady(fetcher), /Filesystem启动失败：进程退出/u);
});

test('runtime summaries are validated before the UI presents them as available', async () => {
  const fetcher = async () => Response.json({ runtimes: [
    { ...runtime({ state: 'running', installed: true, enabled: true, running: true }), id: 'unrelated' },
    { ...runtime(), argsStale: 'false' },
  ] });

  assert.equal(await readAgentFilesystemStatus(fetcher), null);
});
