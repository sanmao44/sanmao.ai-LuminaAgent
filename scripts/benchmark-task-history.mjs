import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createTsRequire } from '../tests/ts-require.mjs';

// Run from the repository root. Only synthetic files in a fresh system temp directory are used.
const rows = Number(process.argv[2] ?? 1000);
const bytes = Number(process.argv[3] ?? 4096);
const samples = Number(process.argv[4] ?? 25);
if (![rows, bytes, samples].every(Number.isSafeInteger) || rows < 12 || bytes < 1 || samples < 3 || rows * bytes > 128 * 1024 ** 2) {
  throw new Error('Usage: node scripts/benchmark-task-history.mjs [rows>=12] [payloadBytes] [samples>=3]');
}
const owner = 'benchmark';
const hash = (s) => createHash('sha256').update(s).digest('hex');
const ownerHash = hash(owner);
const createdAt = '2026-01-01T00:00:00Z';
const payload = 'x'.repeat(bytes);
const records = (agent) => Array.from({ length: rows }, (_, i) => {
  const runId = `run-${i}`;
  const id = agent ? hash(`${ownerHash}\0${runId}`) : `v-${i}`;
  const common = { id, idempotencyKey: id, createdAt };
  return agent ? { ...common, ownerHash, runId, state: 'succeeded', updatedAt: createdAt, completedToolCalls: 2, result: { message: payload } }
    : { ...common, status: i === rows - 1 ? 'running' : 'done', input: { prompt: payload }, pollCount: 0 };
});
const round = (v) => Number(v.toFixed(3));
async function measure(operation, count = samples) {
  const run = async (i) => {
    const start = performance.now();
    await operation(i);
    return performance.now() - start;
  };
  const first = await run(0);
  const durations = [];
  const cpu = process.cpuUsage();
  for (let i = 1; i <= count; i++) durations.push(await run(i));
  const usage = process.cpuUsage(cpu);
  durations.sort((a, b) => a - b);
  return { firstMs: round(first), p50Ms: round(durations[Math.ceil(count * .5) - 1]), p95Ms: round(durations[Math.ceil(count * .95) - 1]),
    maxMs: round(durations.at(-1)), cpuMsPerOp: round((usage.system + usage.user) / 1000 / count), samples: count };
}

for (const storage of ['json', 'sqlite']) {
  const dataDir = await mkdtemp(join(tmpdir(), 'sanmao-task-bench-'));
  process.env.SANMAO_DATA_DIR = process.env.SANMAO_PROVIDER_CONFIG_DIR = dataDir;
  try {
    const load = createTsRequire(process.cwd());
    for (const name of ['video-tasks.json', 'agent-assistant-runs.json']) {
      await writeFile(join(dataDir, name), JSON.stringify(records(name.startsWith('agent')), null, 2) + '\n');
    }
    if (storage === 'sqlite') await load('./lib/database/migration').migrateLegacyStorageToSqlite({ dataDir, providerConfigDir: dataDir });
    const video = load('./lib/video-task-store');
    const agent = load('./apps/api/agent-assistant-runs');
    const id = `v-${rows - 1}`;
    const metrics = {};
    metrics.agentStatus = await measure(async i => {
      const found = await agent.readAgentAssistantRun(owner, `run-${(i * 197) % rows}`);
      assert.equal(found?.result.message.length, bytes);
    });
    metrics.videoStatus = await measure(async i => assert.equal((await video.findVideoTask(`v-${(i * 197) % rows}`))?.input.prompt.length, bytes));
    metrics.workerDue = await measure(async () => assert.deepEqual((await video.listRunnableVideoTasks(Date.now(), 10)).map(t => t.id), [id]));
    metrics.videoHistory = await measure(async () => {
      const page = await video.listVideoTasksPage({ pageSize: 12 });
      assert.equal(page.total, rows);
      assert.equal(page.tasks.length, 12);
    });
    metrics.videoUpdate = await measure(async i => assert.equal((await video.updateActiveVideoTask(id, { pollCount: i + 1 }))?.pollCount, i + 1));
    assert.equal((await video.findVideoTask(id)).pollCount, samples + 1);
    metrics.cancelledUpdate = await measure(async () => assert.equal(await video.updateActiveVideoTask('v-0', { status: 'running' }), null));
    const started = Promise.withResolvers();
    const finish = Promise.withResolvers();
    const run = 'bench-live-checkpoint';
    await agent.startAgentAssistantRun({ body: {}, signal: new AbortController().signal }, run, owner, async (_, execution) => {
      started.resolve(execution);
      await finish.promise;
      return { kind: 'json', body: { message: 'completed' } };
    });
    const execution = await started.promise;
    metrics.agentCheckpoint = await measure(async i => execution.checkpoint({ completedToolCall: true,
      checkpoint: { phase: 'after_tool', toolName: 'read_file', toolCallId: `call-${i}`, outcome: 'completed', replay: 'safe' } }));
    assert.equal((await agent.readAgentAssistantRun(owner, run)).run.completedToolCalls, samples + 1);
    finish.resolve();
    for (let i = 0; ; i++) {
      if ((await agent.readAgentAssistantRun(owner, run)).run.state === 'succeeded') break;
      assert.ok(i < 200);
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    console.log(JSON.stringify({ storage, rows, bytes, node: process.version, rssMiB: round(process.memoryUsage().rss / 1024 ** 2), metrics }));
  } finally {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }
}
