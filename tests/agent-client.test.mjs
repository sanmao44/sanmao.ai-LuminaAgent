import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const client = createTsRequire(process.cwd())('./lib/agent-client');

async function withFetch(handler, callback) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try { return await callback(); } finally { globalThis.fetch = original; }
}

test('shared Agent guidance distinguishes waiting for input from a paused run', () => {
  const waiting = client.assistantRunGuidance({
    runId: 'guidance-waiting',
    state: 'waiting_for_input',
    completedToolCalls: 2,
    updatedAt: new Date().toISOString(),
    inputRequest: { prompt: '请告诉我需要检查的项目目录。', placeholder: '例如：C:\\项目\\sanmao' },
  });
  assert.equal(waiting.kind, 'waiting_for_input');
  assert.equal(waiting.label, '需要你的补充');
  assert.equal(waiting.inputPrompt, '请告诉我需要检查的项目目录。');
  assert.equal(waiting.inputPlaceholder, '例如：C:\\项目\\sanmao');

  const paused = client.assistantRunGuidance({
    runId: 'guidance-paused',
    state: 'paused',
    completedToolCalls: 2,
    updatedAt: new Date().toISOString(),
  });
  assert.equal(paused.kind, 'paused');
  assert.notEqual(paused.kind, waiting.kind);
});

test('terminal Agent guidance names failure and cancellation without implying a manual stop', () => {
  const failed = client.assistantRunGuidance({
    runId: 'guidance-failed', state: 'failed', completedToolCalls: 1,
    updatedAt: new Date().toISOString(), error: '模型返回无效结果。',
  });
  assert.equal(failed.label, '任务失败');
  assert.equal(failed.detail, '模型返回无效结果。');

  const cancelled = client.assistantRunGuidance({
    runId: 'guidance-cancelled', state: 'cancelled', completedToolCalls: 1,
    updatedAt: new Date().toISOString(),
  });
  assert.equal(cancelled.label, '任务已取消');
  assert.equal(cancelled.detail, '这轮任务已取消。');
});

test('interrupted Agent guidance explains whether replay is safe', () => {
  const safe = client.assistantRunGuidance({
    runId: 'recovery-safe', state: 'interrupted', completedToolCalls: 1,
    updatedAt: new Date().toISOString(), recovery: 'safe_to_continue',
  });
  assert.match(safe.detail, /自动续跑/);
  const review = client.assistantRunGuidance({
    runId: 'recovery-review', state: 'interrupted', completedToolCalls: 0,
    updatedAt: new Date().toISOString(), recovery: 'needs_review',
  });
  assert.match(review.detail, /外部副作用/);
  const impossible = client.assistantRunGuidance({
    runId: 'recovery-impossible', state: 'interrupted', completedToolCalls: 0,
    updatedAt: new Date().toISOString(), recovery: 'cannot_resume',
    error: '服务进程已重启。',
  });
  assert.equal(impossible.detail, '服务进程已重启。');
});

test('the client exposes interrupted recovery only for an explicit text-only action', () => {
  const safe = {
    runId: 'recovery-action-safe', state: 'interrupted', completedToolCalls: 1,
    updatedAt: new Date().toISOString(), recovery: 'safe_to_continue', resumeCapability: 'text_only',
  };
  assert.equal(client.canControlAssistantRun(safe, 'resume_interrupted'), true);
  assert.equal(client.canControlAssistantRun({ ...safe, resumeCapability: 'none' }, 'resume_interrupted'), false);
  assert.equal(client.canControlAssistantRun({ ...safe, state: 'paused' }, 'resume_interrupted'), false);
});

test('shared Agent client enforces the common context limit and stream contract', async () => {
  let request;
  const intentPreview = { deliverable: 'TEXT', mode: 'execute', reason: '请求文案', confidence: 'high', route: 'text', contextNeed: 'none' };
  const result = await withFetch(async (input, options) => {
    request = { input, options };
    return new Response(JSON.stringify({ ok: true, message: '完成', deliverable: 'TEXT', intentPreview }), {
      headers: { 'content-type': 'application/json' },
    });
  }, () => client.requestAgent({
    source: 'canvas',
    messages: Array.from({ length: 15 }, (_, index) => ({ role: 'user', content: `消息 ${index + 1}` })),
    model: 'chat-model',
    deliverable: 'TEXT',
  }));

  const payload = JSON.parse(request.options.body);
  assert.equal(payload.messages.length, client.AGENT_CONTEXT_MESSAGE_LIMIT);
  assert.equal(payload.messages[0].content, '消息 4');
  assert.equal(payload.stream, true);
  assert.equal(payload.deliverable, 'TEXT');
  assert.equal(result.deliverable, 'TEXT');
  assert.deepEqual(result.intentPreview, intentPreview);
});

test('shared Agent client parses split CRLF SSE frames in order', async () => {
  const events = [];
  const intentPreview = { deliverable: 'IMAGE', mode: 'execute', reason: '明确生图请求', confidence: 'high', route: 'image', contextNeed: 'recent' };
  const chunks = [
    'data: {"type":"status","message":"正在回答"}\r\n\r\n',
    'data: {"type":"delta","text":"第一段"}\r\n',
    '\r\ndata: {"type":"delta","text":"第二段"}\r\n\r\n',
    `data: ${JSON.stringify({ type: 'final', message: '第一段第二段', deliverable: 'IMAGE', intentPreview })}\r\n\r\n`,
  ].map((value) => new TextEncoder().encode(value));
  const result = await withFetch(async () => new Response(new ReadableStream({
    pull(controller) {
      const chunk = chunks.shift();
      if (chunk) controller.enqueue(chunk);
      else controller.close();
    },
  }), { headers: { 'content-type': 'text/event-stream' } }), () => client.requestAgent({
    messages: [{ role: 'user', content: '描述图片' }],
    deliverable: 'IMAGE',
  }, { onEvent: (event) => events.push(event.type) }));

  assert.equal(result.message, '第一段第二段');
  assert.equal(result.deliverable, 'IMAGE');
  assert.deepEqual(result.intentPreview, intentPreview);
  assert.deepEqual(events, ['status', 'delta', 'delta', 'final']);
});


test('shared Agent client preserves streamed CLARIFY metadata', async () => {
  const result = await client.readAgentEventStream(new Response(
    `data: ${JSON.stringify({ type: 'final', message: '请先明确交付物。', deliverable: 'CLARIFY', needsInput: true })}\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  ));

  assert.equal(result.deliverable, 'CLARIFY');
  assert.equal(result.needsInput, true);
});
test('undo does not claim success when a 200 response has invalid JSON', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return new Response('{', { status: 200, headers: { 'content-type': 'application/json' } });
  }, async () => {
    await assert.rejects(
      client.resumeAgentRun('undo_fixture', 'undo'),
      /响应无法核对；请先检查文件，再决定是否重试/,
    );
  });
  assert.equal(request.options.method, 'POST');
  assert.deepEqual(JSON.parse(request.options.body), { action: 'undo' });
});

test('undo requires an explicit successful response body', async () => {
  await withFetch(async () => new Response(JSON.stringify({}), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  }), async () => {
    await assert.rejects(
      client.resumeAgentRun('undo_fixture', 'undo'),
      /服务器未确认撤销结果.*请先检查文件/,
    );
  });
});


test('managed run polling exposes a transient connection warning and clears it after recovery', async () => {
  const notices = [];
  const statuses = [];
  let calls = 0;
  const running = {
    runId: 'connection-run', state: 'running', completedToolCalls: 1,
    updatedAt: '2026-11-30T00:00:00.000Z',
  };
  const failed = {
    runId: 'connection-run', state: 'failed', completedToolCalls: 1,
    updatedAt: '2026-11-30T00:00:03.000Z', error: '执行器失败。',
  };
  await withFetch(async () => {
    calls += 1;
    if (calls === 2) throw new Error('network down');
    if (calls === 4) {
      return new Response(JSON.stringify({ run: failed }), { headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ run: running }), { headers: { 'content-type': 'application/json' } });
  }, async () => {
    await assert.rejects(
      client.waitForAssistantRun('connection-run', {
        onRunStatus: (status) => statuses.push(status),
        onRunConnectionIssue: (message) => notices.push(message),
      }, 0),
      (error) => {
        assert.equal(error.name, 'AgentRunFailedError');
        assert.equal(error.terminalState, 'failed');
        return true;
      },
    );
  });

  assert.deepEqual(notices, ['暂时无法确认任务状态，正在重新连接…', '']);
  assert.equal(statuses.some((status) => status.connectionIssue === '暂时无法确认任务状态，正在重新连接…'), true);
  assert.equal(statuses.at(-1).state, 'failed');
  assert.equal('connectionIssue' in statuses.at(-1), false);
});


test('managed run HTTP failure polls its original run without resubmitting work', async () => {
  let submissions = 0;
  let statusReads = 0;
  const runId = 'dispatch-response-lost';
  const result = await withFetch(async (input, options) => {
    const url = String(input);
    if (url === '/api/agent') {
      submissions += 1;
      assert.equal(options.method, 'POST');
      return new Response(JSON.stringify({ error: 'proxy response was lost' }), {
        status: 502, headers: { 'content-type': 'application/json' },
      });
    }
    if (url === '/api/agent/runs/' + runId + '/execution') {
      statusReads += 1;
      return new Response(JSON.stringify({
        run: { runId, state: 'succeeded', completedToolCalls: 2, updatedAt: new Date().toISOString() },
        result: { ok: true, message: '原任务已完成。' },
      }), { headers: { 'content-type': 'application/json' } });
    }
    throw new Error('unexpected request: ' + url);
  }, () => client.requestAgent({
    managedRun: true,
    runId,
    source: 'canvas',
    messages: [{ role: 'user', content: '执行一次，不重复计费' }],
    model: 'auto',
    deliverable: 'TEXT',
  }));

  assert.equal(submissions, 1);
  assert.equal(statusReads, 1);
  assert.equal(result.message, '原任务已完成。');
});


test('approval streams yield step receipts and require an explicit final response', async () => {
  const step = { id: 'one', state: 'running' };
  const onlyStep = 'data: ' + JSON.stringify({ type: 'command_step', commandStep: step }) + '\n\n';
  const received = [];
  const respond = (body) => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
  await withFetch(async (_url, options) => {
    assert.equal(options.headers.Accept, 'text/event-stream');
    assert.deepEqual(JSON.parse(options.body), { action: 'approve' });
    return respond(onlyStep);
  }, async () => {
    await assert.rejects(client.resumeAgentRun('approval-one', 'approve', { onCommandStep: (item) => received.push(item) }), /流式响应不完整/);
  });
  assert.deepEqual(received, [step]);
  const final = { type: 'final', ok: false, message: '命令已失败', resumeStatus: 200, commandSteps: [{ ...step, state: 'failed', exitCode: 7 }] };
  await withFetch(async () => respond(onlyStep + 'data: ' + JSON.stringify(final) + '\n\n'), async () => {
    const response = await client.resumeAgentRun('approval-two', 'approve', { onCommandStep() {} });
    assert.equal(response.ok, false);
    assert.equal(response.commandSteps[0].exitCode, 7);
  });
});

test('managed reply polling delivers only new text and delivers the last prefix before cancellation', async () => {
  const runId = 'partial-visible-run';
  const snapshots = [
    { state: 'running', partialText: '第一段' },
    { state: 'running', partialText: '第一段' },
    { state: 'running', partialText: '第' },
    { state: 'cancelled', partialText: '第一段第二段' },
  ];
  const text = [];
  await withFetch(async () => {
    const { state, partialText } = snapshots.shift();
    return Response.json({ run: { runId, state, completedToolCalls: 0, updatedAt: new Date().toISOString() }, partialText });
  }, async () => {
    await assert.rejects(client.waitForAssistantRun(runId, { onEvent: (event) => text.push(event.text) }, 1), (error) => error.terminalState === 'cancelled');
  });
  assert.deepEqual(text, ['第一段', '第二段']);
});

test('reattaching a managed run reports each observed command receipt and returns the final receipt', async () => {
  const runId = 'reattach-command-receipts';
  const executionPlan = {
    revision: 2, status: 'running', objective: '修复并复验', acceptanceCriteria: ['测试通过'],
    steps: [{ id: 'test', kind: 'execute', label: '运行测试', purpose: '验证修改', status: 'completed' }],
  };
  const verificationSummary = { passed: ['test'], pending: [], verifiedReadbacks: 0, pendingReadbacks: 0, pendingRetests: 0, unconfirmed: false, checkpointSequence: 2 };
  const runningStep = {
    id: 'compile', label: 'compile', executable: 'npm', args: ['run', 'check'], directory: '/fixture',
    state: 'running', exitCode: null, durationMs: 0, stdout: '', stderr: '', outputTruncated: false,
  };
  const completedStep = { ...runningStep, state: 'succeeded', exitCode: 0, durationMs: 120, stdout: 'check passed' };
  const snapshots = [
    { run: { runId, state: 'running', completedToolCalls: 1, updatedAt: new Date().toISOString(), executionPlan }, commandSteps: [runningStep] },
    { run: { runId, state: 'succeeded', completedToolCalls: 1, updatedAt: new Date().toISOString(), executionPlan, verificationSummary }, commandSteps: [completedStep], result: { ok: true, message: 'done' } },
  ];
  const observed = [];
  let statusReads = 0;
  const result = await withFetch(async (input) => {
    assert.match(String(input), new RegExp('/api/agent/runs/' + runId + '/execution$'));
    statusReads += 1;
    const snapshot = snapshots.shift();
    assert.ok(snapshot, 'must not poll after the terminal receipt');
    return Response.json(snapshot);
  }, () => client.waitForAssistantRun(runId, { onCommandSteps: (steps) => observed.push(steps) }, 0));

  assert.equal(statusReads, 2);
  assert.deepEqual(observed, [[runningStep], [completedStep]]);
  assert.deepEqual(result.commandSteps, [completedStep]);
  assert.deepEqual(result.executionPlan, executionPlan);
  assert.deepEqual(result.verificationSummary, verificationSummary);
});

test('managed cancellation returns its partial file delivery when the server has verified it', async () => {
  const run = { runId: 'cancel-verified-files', state: 'cancelled', completedToolCalls: 3, updatedAt: new Date().toISOString() };
  const result = { ok: false, cancelled: true, resultState: 'partial', message: '本轮已停止。', files: [{ name: 'b.md' }] };
  await withFetch(async () => Response.json({ run, result }), async () => {
    assert.deepEqual(await client.waitForAssistantRun(run.runId), result);
  });
  await withFetch(async () => Response.json({ run, result: { cancelled: true } }), async () => {
    await assert.rejects(client.waitForAssistantRun(run.runId), (error) => error.name === 'AbortError' && error.terminalState === 'cancelled');
  });
});

test('failed verification returns only the matching candidate and preserves the terminal failure label', async () => {
  const run = { runId: 'review-candidate', state: 'failed', verificationGap: 'visual_review', completedToolCalls: 1, updatedAt: new Date().toISOString() };
  const result = { ok: true, resultState: 'partial', verificationGap: 'visual_review', message: '保留候选稿', images: [{ url: 'candidate.png' }] };
  assert.equal(client.assistantRunGuidance(run).label, '验收未通过');
  await withFetch(async () => Response.json({ run, result }), async () => {
    assert.deepEqual(await client.waitForAssistantRun(run.runId), result);
  });
  for (const patch of [{ verificationGap: 'retest' }, { resultState: 'complete' }, { ok: false }, { message: '' }]) {
    await withFetch(async () => Response.json({ run, result: { ...result, ...patch } }), async () => {
      await assert.rejects(client.waitForAssistantRun(run.runId), (error) => error.terminalState === 'failed');
    });
  }
});

test('unchanged polls avoid redundant UI updates without suppressing stream deltas or recovery', async () => {
  let polls = 0;
  const statuses = [], deltas = [];
  const running = { runId: 'dedup-status', state: 'running', updatedAt: '2026-01-01T00:00:00Z', completedToolCalls: 0 };
  await withFetch(async () => {
    if (++polls === 3) throw new Error('offline');
    return Response.json(polls === 5 ? { run: { ...running, state: 'succeeded' }, result: { message: 'done' } }
      : { run: running, partialText: 'abc'.slice(0, polls) });
  }, async () => {
    await client.waitForAssistantRun(running.runId, { onRunStatus: run => statuses.push(run.connectionIssue ? 'offline' : run.state),
      onEvent: event => deltas.push(event.text) }, 0);
  });
  assert.deepEqual(statuses, ['running', 'offline', 'running', 'succeeded']);
  assert.deepEqual(deltas, ['a', 'b', 'c']);
});

test('pending approval is delivered once, without further polling or an execution success label', async () => {
  const run = { runId: 'approval-test', state: 'waiting_for_approval', completedToolCalls: 0, updatedAt: new Date().toISOString() };
  let requests = 0;
  await withFetch(async () => { requests++; return Response.json({ run, result: { needsApproval: true, approval: { id: 'apv' } } }); }, async () => {
    const result = await client.waitForAssistantRun(run.runId, { signal: AbortSignal.timeout(2000) }, 1);
    assert.equal(result.approval.id, 'apv');
    assert.equal(requests, 1);
    assert.equal(client.assistantRunStatusLabel(run), '等待确认');
    assert.equal(client.canControlAssistantRun(run, 'resume'), false);
  });
});

test('the waiting page automatically reads only a confirmed original job once across transient HTTP failures', async () => {
  const run = { runId: 'job-ui', state: 'interrupted', updatedAt: '2026-12-12', completedToolCalls: 1, recovery: 'safe_to_continue',
    checkpoint: { sequence: 1, phase: 'after_tool', outcome: 'completed', replay: 'manual' },
    mcpJobAvailable: true, mcpJobAutoResumeAvailable: true };
  for (const scenario of ['success', 'race', 'lost', 'still_pending']) {
    const calls = [], seen = [];
    await withFetch(async (url, options) => {
      assert.equal(url, '/api/agent/runs/job-ui/execution');
      calls.push(options.method || 'GET');
      if (calls.length === 1) return Response.json({ run });
      if (calls.length === 2) {
        assert.deepEqual(JSON.parse(options.body), { action: 'resume_mcp_job' });
        if (scenario === 'race') return Response.json({}, { status: 409 });
        if (scenario === 'lost') throw new TypeError('disconnected');
        return Response.json({ run: { ...run, state: 'running' } }, { status: 202 });
      }
      if (scenario === 'still_pending') return Response.json({ run });
      return Response.json({ run: { ...run, state: 'succeeded' }, result: { message: '收到原结果' } });
    }, async () => {
      const result = client.waitForAssistantRun(run.runId, { onRunStatus: status => seen.push(status.state), signal: AbortSignal.timeout(3000) }, 1);
      if (scenario === 'still_pending') await assert.rejects(result, e => e.name === 'AgentInterruptedError' && e.agentRunStatus.mcpJobAvailable);
      else { assert.equal((await result).message, '收到原结果'); assert.ok(!seen.includes('interrupted')); }
    });
    assert.deepEqual(calls, ['GET', 'POST', 'GET']);
  }
});

test('automatic recovery requires a complete durable checkpoint and current capability', () => {
  for (const extra of [
    { resumeCapability: 'text_only' },
    { projectRetestAvailable: true },
    { savedImageDeliveryAvailable: true },
    { mcpJobAvailable: true, checkpoint: { sequence: 1, phase: 'after_tool', outcome: 'completed', replay: 'manual' } },
    { mcpJobAutoResumeAvailable: true },
    { mcpJobAvailable: true, mcpJobAutoResumeAvailable: true, recovery: 'needs_review' },
    { resumeCapability: 'text_only', checkpoint: { sequence: 1, phase: 'after_tool', outcome: 'completed', replay: 'safe' },
      automaticResumeBlocked: true },
  ]) {
    const run = { runId: 'no-auto', state: 'interrupted', updatedAt: '2026-12-12', completedToolCalls: 1,
      recovery: 'safe_to_continue', ...extra };
    assert.equal(client.canAutomaticallyResumeAssistantRun(run), false);
  }
});
