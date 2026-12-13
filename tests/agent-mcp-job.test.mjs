import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { readMcpJobReceipt } = load('./packages/contracts/mcp');
const { parseMcpCallResult } = load('./lib/mcp/protocol');
const { observedMcpJob, mcpJobReader, mcpJobAtCheckpoint } = load('./packages/agent-core/mcp-job');
const { verifyMcpJob, readbackInputDigest } = load('./apps/api/agent-mcp-job');
const { MCP_JOB_READ } = load('./packages/tool-runtime/tool-loop');
const job = { kind: 'task', id: 'a1', state: 'pending' };
const schema = { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] };
const submit = { name: 'one__create', serverId: 'one', operation: 'create', readOnly: false, filesystem: false };
const reader = { ...submit, name: 'one__get_task_status', operation: 'get_task_status', readOnly: true, schema };
const receipt = (id, job) => ({ role: 'tool', tool_call_id: id, content: JSON.stringify({ ok: true, job }) });
const input = { calls: [{ id: 'send', name: submit.name }], receipts: [receipt('send', job)], tools: [submit, reader],
  remaining: 60, canContinue: () => true, read: () => assert.fail('unexpected tool'), wait: async () => {} };

test('only explicit, consistent structured job receipts and unsigned links can prove delivery', () => {
  for (const value of ['task_id:123 running', { id: 'a1', status: 'queued' }, { jobId: 'a1', generationId: 'a1', state: 'done' },
    { task_id: 'a1', id: 'b2', status: 'pending' }, { taskId: 'a1', state: 'done', status: 'processing' },
    { task_id: 'a1', status: 'done', error: 'failed' }, { task_id: 'a1\nsecret', status: 'failed' }, { job_id: -1, state: 'queued' }]) {
    assert.equal(readMcpJobReceipt(value), undefined);
  }
  for (const url of ['https://cdn.example/file?key=private', 'file:///tmp/sample', 'https://user@cdn.example/safe',
    'https://cdn.example/file)\n[click](bad)', 'https://cdn.example/file#secret', 'https://localhost/file', 'https://127.0.0.1/file']) {
    assert.equal(readMcpJobReceipt({ task_id: 'a1', status: 'completed', output_url: url }).output, undefined);
  }
  assert.equal(readMcpJobReceipt({ task_id: 'a1', status: 'done', output_url: 'https://cdn.example/one', imageUrl: 'https://cdn.example/two' }).output, undefined);
  assert.deepEqual(readMcpJobReceipt({ generationId: 0, status: 'accepted' }), { kind: 'generation', id: 0, state: 'pending' });
  assert.equal(observedMcpJob(JSON.stringify({ ok: true, content: JSON.stringify({ job }) })), undefined);
  const raw = { taskId: 'a1', status: 'queued' };
  const parse = text => parseMcpCallResult({ structuredContent: raw, content: [{ type: 'text', text: JSON.stringify(text) }] });
  assert.deepEqual(parse(raw).job, job);
  assert.equal(parse({ taskId: 'b2', status: 'queued' }).isError, true);
  assert.equal(parse({ taskId: 'a1', status: 'completed' }).job, undefined);
});

test('a status lookup has one exact schema, one job kind and one allowed connector', async () => {
  for (const invalid of [{ readOnly: false }, { serverId: 'other' }, { filesystem: true }, { operation: 'get_job_status' },
    { operation: 'submit_task' }, { schema: { ...schema, required: [] } }, { schema: { ...schema, required: ['task_id', 'other'] } },
    { schema: { ...schema, oneOf: [] } }, { schema: { ...schema, properties: { task_id: { type: 'integer' } } } }]) {
    assert.equal(mcpJobReader(job, 'one', [{ ...reader, ...invalid }]), undefined);
  }
  assert.deepEqual(mcpJobReader({ ...job, id: 7 }, 'one', [{ ...reader, operation: 'getTaskStatus',
    schema: { ...schema, properties: { task_id: { type: 'integer' } } } }]), { name: reader.name, args: { task_id: 7 } });
  for (const tools of [[submit], [submit, reader, reader], [submit, reader, { ...reader, name: 'another' }]]) {
    assert.equal((await verifyMcpJob({ ...input, tools })).verificationGap, 'unconfirmed');
  }
  assert.equal((await verifyMcpJob({ ...input, calls: [...input.calls, { id: 'send', name: reader.name }] })).verificationGap, 'unconfirmed');
});

test('polls back off, keep the same id, and are bounded even when every response says pending', async () => {
  const delays = [], ids = new Set(), saved = [];
  let clock = 0;
  const result = await verifyMcpJob({ ...input, now: () => clock, wait: async ms => { clock += ms; delays.push(ms); },
    serverDigest: () => 'c'.repeat(64), onAccepted: async (proof, id) => saved.push({ proof, id }),
    read: async call => {
      assert.equal(saved.length, 1);
      assert.equal(call[MCP_JOB_READ], 'a1');
      assert.equal(call.function.name, reader.name);
      assert.deepEqual(JSON.parse(call.function.arguments), { task_id: 'a1' });
      ids.add(call.id);
      return [receipt(call.id, job)];
    } });
  assert.equal(result.verificationGap, 'readback');
  assert.equal(result.pending, true);
  assert.equal(result.trace.length, 12);
  assert.equal(ids.size, 12);
  assert.deepEqual(delays.slice(0, 4), [800, 1600, 3200, 6400]);
  assert.ok(clock < 120000);
  assert.equal(saved[0].id, 'send');
  assert.equal(saved[0].proof.inputDigest, readbackInputDigest({ task_id: 'a1' }));
  assert.equal((await verifyMcpJob({ ...input, remaining: 0 })).trace.length, 0);
  assert.equal((await verifyMcpJob({ ...input, deadline: 0 })).trace.length, 0);
});

test('wrong job, unknown outcomes, read exceptions and cancellation cannot turn into a new submission', async () => {
  for (const state of [{ ...job, id: 'b2' }, { ...job, kind: 'job' }, { ...job, state: 'completed' }, { ...job, state: 'failed' }]) {
    const result = await verifyMcpJob({ ...input, read: async call => [receipt(call.id, state)] });
    assert.ok(result.verificationGap);
    assert.equal(result.trace.length, 1);
    assert.match(result.message, /a1/);
  }
  const failure = await verifyMcpJob({ ...input, read: async () => { throw new Error('private response'); } });
  assert.equal(failure.verificationGap, 'unconfirmed');
  assert.doesNotMatch(failure.message, /private/);
  const stop = new AbortController();
  let called = 0;
  await assert.rejects(verifyMcpJob({ ...input, signal: stop.signal, read: async call => { called++; return [receipt(call.id, job)]; },
    wait: async () => { stop.abort(new Error('cancelled')); } }), /cancelled/);
  assert.equal(called, 1);
});

test('a readback checkpoint is invalidated by another action or an unrelated pending lookup', () => {
  const proof = { sequence: 2, serverId: 'one', reader: reader.name, serverConfigDigest: 'c'.repeat(64), inputDigest: readbackInputDigest({ task_id: 'a1' }), kind: 'task', id: 'a1' };
  const record = { requestReplaySafe: false, savedMcpJob: proof, checkpoint: { sequence: 2, phase: 'before_tool', outcome: 'unknown', replay: 'manual', toolName: reader.name, inputDigest: proof.inputDigest } };
  assert.equal(mcpJobAtCheckpoint(record).id, 'a1');
  for (const patch of [{ sequence: 3 }, { toolName: 'other' }, { inputDigest: 'e'.repeat(64) }, { replay: 'safe' }, { outcome: 'failed' }]) {
    assert.equal(mcpJobAtCheckpoint({ ...record, checkpoint: { ...record.checkpoint, ...patch } }), undefined);
  }
});
