/** Synthetic provider + MCP server used only by smoke-agent-project-retest.mjs --mcp. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function remoteJobFixture() {
  const background = process.argv.includes('--background');
  const approval = process.argv.includes('--approval');
  const tools = [
    { name: 'create_video', description: 'Create an animation.', annotations: { readOnlyHint: false },
      inputSchema: { type: 'object', properties: { seconds: { type: 'integer' } }, required: ['seconds'] } },
    { name: 'get_task_status', description: 'Check the progress of an existing task.', annotations: { readOnlyHint: true },
      inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
  ];
  let writes = 0, reads = 0, modelCalls = 0, restarted = false, offline = false;
  const brief = '用 ClipForge 制作一条 15 秒动画短片';
  function handle(path, body, response, send) {
    if (path === '/responses') {
      assert.ok(!restarted && ++modelCalls <= 4, 'model replay');
      const names = (body.tools || []).map(t => t.name || t.function?.name);
      const classify = JSON.stringify(body.input).includes('只判断当前用户的请求模式');
      const decision = { mode: 'execute', deliverable: 'TEXT', operation: 'create', toolExecutionRequired: true,
        requiredCapabilities: ['mcp'], requestedScope: { target: 'external' }, constraints: [], acceptanceCriteria: ['取得任务回执'],
        budgetProfile: 'balanced', ambiguities: [], confidence: 'high', reason: 'fixture' };
      const output = classify ? [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(decision) }] }]
        : [{ type: 'function_call', call_id: 'qa-submit', name: 'clipforge__create_video', arguments: '{"seconds":15}' }];
      if (!classify) {
        assert.ok(names.includes('clipforge__create_video'), 'missing submit');
        assert.ok(names.includes('clipforge__get_task_status'), 'missing reader');
        assert.ok(!names.includes('project_terminal'), 'unexpected terminal');
      }
      const result = { object: 'response', model: 'deepseek-flash', status: 'completed', output, usage: { input_tokens: 11, output_tokens: 9, total_tokens: 20 } };
      if (!body.stream) return send(response, result);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.end(`data: ${JSON.stringify({ type: 'response.completed', response: result })}\n\n`);
      return;
    }
    assert.equal(path, '/mcp');
    const reply = result => send(response, { jsonrpc: '2.0', id: body.id, result });
    if (body.method === 'initialize') return reply({ protocolVersion: body.params.protocolVersion, capabilities: { tools: {} } });
    if (body.method === 'notifications/initialized') return send(response, {}, 202);
    if (body.method === 'tools/list') return reply({ tools });
    assert.equal(body.method, 'tools/call');
    if (body.params.name === 'create_video') {
      writes++;
      assert.equal(writes, 1);
      assert.deepEqual(body.params.arguments, { seconds: 15 });
      return reply({ structuredContent: { task_id: 'job-15', status: 'queued' } });
    }
    assert.equal(body.params.name, 'get_task_status');
    assert.deepEqual(body.params.arguments, { task_id: 'job-15' });
    reads++;
    if (background && reads <= 6) return send(response, {}, 503); // Three failed reads, each with one transport retry.
    if (approval && reads <= 2) return send(response, {}, 503);
    if (!background && !approval && !restarted) return; // Kill only the test process while this actual HTTP read is in flight.
    if (offline) return send(response, {}, 503);
    return reply({ structuredContent: { task_id: 'job-15', status: 'completed', video_url: 'https://cdn.example/movie.mp4' } });
  }
  return {
    handle,
    configure: async (dir, baseUrl) => writeFile(join(dir, 'mcp', 'servers.json'), JSON.stringify({ version: 1, servers: [
      { name: 'ClipForge', id: 'clipforge', enabled: true, allowWrite: true, lazy: true, url: baseUrl + '/mcp' },
    ] })),
    async run({ http, poll, model, runPath, restartOwnedApp, ui, origin, fixture, outage }) {
      const verifyBackground = async (path, before) => {
        // No status requests while the server exhausts the first round and starts the next.
        await poll(() => reads, count => count >= 7, 'server-side readback after disconnect', 35_000);
        const final = await poll(() => http(path), data => data.run.state !== 'running', 'background readback');
        console.log(JSON.stringify({ background, ui, state: final.run.state, writes, reads, modelCallsOnResume: modelCalls - before }));
        assert.equal(final.run.state, 'succeeded');
        assert.equal(final.run.mcpJobAutoResumeAvailable, undefined);
        assert.equal(final.run.verificationSummary.verifiedReadbacks, 1);
        assert.match(final.result.message, /https:\/\/cdn\.example\/movie\.mp4/);
        assert.equal(final.result.mcpTools.filter(tool => !tool.readOnly).length, 1);
        assert.equal(final.result.mcpTools.at(-1).ok, true);
        assert.equal(final.result.verificationGap, undefined);
        assert.equal(final.result.mcpJobPending, undefined);
        assert.equal(final.result.remoteDelivery, 'link_only');
        assert.deepEqual([writes, reads, modelCalls], [1, 7, before]);
      };
      if (approval) await http('/api/settings', { mcpApprovalPolicy: 'always' }, 200, 'PATCH');
      if (ui) {
        const { checkRemoteJobUi } = await import('./smoke-agent-remote-job-ui.mjs');
        return checkRemoteJobUi({ http, poll, runPath, origin, fixture, brief, outage, approval,
          verifyBackground: background ? verifyBackground : undefined,
          counters: () => ({ writes, reads, modelCalls }),
          restart: async () => { restarted = true; offline = outage; await restartOwnedApp(); },
          backOnline: () => { offline = false; },
        });
      }
      const runId = 'qa-plugin-remote-job';
      const path = runPath(runId);
      await http('/api/agent', { model: model.id, webMode: 'off', managedRun: true, runId,
        messages: [{ role: 'user', content: brief }] }, 202);
      if (approval) {
        const waiting = await poll(() => http(path), data => data.run.state !== 'running', 'approval missing');
        assert.equal(waiting.run.state, 'waiting_for_approval');
        assert.deepEqual([writes, reads], [0, 0]);
        const before = modelCalls;
        const approved = await http(`/api/agent/runs/${encodeURIComponent(waiting.result.approval.id)}`, { action: 'approve' });
        const final = await http(path);
        console.log(JSON.stringify({ approval, state: final.run.state, writes, reads, modelCallsOnResume: modelCalls - before }));
        assert.equal(final.run.state, 'succeeded');
        assert.equal(final.result.verificationGap, undefined);
        assert.match(approved.message, /https:\/\/cdn\.example\/movie\.mp4/);
        assert.equal(approved.remoteDelivery, 'link_only');
        assert.deepEqual(approved.mcpTools.map(tool => tool.ok), [true, false, true]);
        assert.doesNotMatch(JSON.stringify([approved, final]), /verifiedJobRead|serverConfigDigest|savedMcpJob/);
        assert.deepEqual([writes, reads, modelCalls], [1, 3, before]);
        return;
      }
      if (background) {
        await poll(() => reads, count => count > 0, 'initial lookup', 30_000);
        return verifyBackground(path, modelCalls);
      }
      const pending = await poll(() => http(path), data => reads > 0 || data.run.state !== 'running', 'pending read', 30000);
      assert.equal(pending.run.state, 'running');
      assert.equal(pending.run.checkpoint.phase, 'before_tool');
      assert.equal(pending.run.checkpoint.toolName, 'clipforge__get_task_status');
      const before = modelCalls;
      await restartOwnedApp();
      restarted = true;
      const interrupted = await http(path);
      assert.equal(interrupted.run.state, 'interrupted');
      assert.equal(interrupted.run.mcpJobAvailable, true);
      assert.equal(interrupted.run.mcpJobAutoResumeAvailable, true);
      // The public checkpoint includes a digest, while the recovery message names the job.
      assert.match(interrupted.run.error, /job-15/);
      assert.match(interrupted.run.checkpoint.inputDigest, /^[a-f0-9]{64}$/);
      const assertPublic = object => {
        for (const [key, value] of Object.entries(object)) {
          assert.ok(!['savedMcpJob', 'serverConfigDigest', 'jobRead', 'mcpJobAutoResumeUsed'].includes(key), `unexpected private field ${key}`);
          if (key === 'inputDigest') assert.equal(object === interrupted.run.checkpoint, true);
          if (value && typeof value === 'object') assertPublic(value);
          else if (object !== interrupted.run || key !== 'error') assert.doesNotMatch(String(value), /job-15/);
        }
      };
      assertPublic(interrupted);
      await http(path, { action: 'resume_interrupted' }, 202);
      const final = await poll(() => http(path), data => data.run.state !== 'running', 'restarted read');
      console.log(JSON.stringify({ state: final.run.state, writes, reads, modelCallsOnResume: modelCalls - before }));
      assert.equal(final.run.state, 'succeeded');
      assert.equal(final.run.verificationSummary.verifiedReadbacks, 1);
      assert.match(final.result.message, /https:\/\/cdn\.example\/movie\.mp4/);
      assert.match(final.result.message, /尚未检查/);
      assert.deepEqual([writes, reads, modelCalls], [1, 2, before]);
    },
  };
}
