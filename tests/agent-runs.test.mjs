import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { buildToolRuntimeModule } from './tools-build.mjs';
import { createTsRequire } from './ts-require.mjs';

const resume = await readFile(new URL('../lib/agent/resume.ts', import.meta.url), 'utf8');
const client = await readFile(new URL('../lib/agent-client.ts', import.meta.url), 'utf8');
const card = await readFile(new URL('../components/AgentApprovalCard.tsx', import.meta.url), 'utf8');
const page = await readFile(new URL('../app/page.tsx', import.meta.url), 'utf8');
const { ToolRuntime } = await buildToolRuntimeModule();
const { streamAgentResult } = createTsRequire(process.cwd())('./apps/api/agent-stream');


test('风险调用不当场执行，而是整批延后等确认', async () => {

  // MCP 调用先过本机一侧的路径检查（Filesystem、上传来源），再进审批判定。
  const runtime = new ToolRuntime({
    context: { fileGeneration: false, deliveryRequest: false, skillsEnabled: false, imageAllowed: false, mcpAdmin: false, canvas: false },
    extraTools: [{ id: 'mcp:github:create_issue', name: 'github__create_issue', description: 'create', schema: { type: 'object' }, permissions: ['network'], tags: ['mcp'], source: 'mcp', risk: 'write', gating: () => true, mcp: { serverId: 'github', serverName: 'GitHub', toolName: 'create_issue', readOnly: false, blocked: false } }],
    authorize: () => 'defer',
    execute: async () => { throw new Error('must not execute'); },
  });
  const result = await runtime.execute({ id: 'approval-call', function: { name: 'github__create_issue', arguments: '{}' } });
  assert.equal(result.deferred, true);
  assert.deepEqual(result.results, []);


});

test('approval runtime returns deferred calls without execution', async () => {
  const runtime = new ToolRuntime({
    context: { fileGeneration: false, deliveryRequest: false, skillsEnabled: false, imageAllowed: false, mcpAdmin: false, canvas: false },
    extraTools: [{ id: 'mcp:github:create_issue', name: 'github__create_issue', description: 'create', schema: { type: 'object' }, permissions: ['network'], tags: ['mcp'], source: 'mcp', risk: 'write', gating: () => true, mcp: { serverId: 'github', serverName: 'GitHub', toolName: 'create_issue', readOnly: false, blocked: false } }],
    authorize: () => 'defer', execute: async () => { throw new Error('must not execute'); },
  });
  const result = await runtime.execute({ id: 'approval-call-2', function: { name: 'github__create_issue', arguments: '{}' } });
  assert.equal(result.deferred, true);
  assert.deepEqual(result.results, []);
});

test('流式与非流式都带上待确认信息，前端两种路径都能渲染', async () => {
  const approval = { id: 'approval-1', expiresAt: Date.now() + 60_000, message: 'needs confirmation', calls: [{ name: 'github__create_issue' }] };
  const response = await streamAgentResult(null, {
    fallback: 'waiting for approval', images: [], files: [], generations: [], model: 'test-model', deliverable: 'TEXT', approval,
  });
  const events = (await response.text()).trim().split('\n\n').map((frame) => JSON.parse(frame.slice(6)));
  const approvalEvent = events.find((event) => event.type === 'approval_required');
  const finalEvent = events.find((event) => event.type === 'final');
  assert.equal(approvalEvent?.approvalId, approval.id);
  assert.equal(finalEvent?.needsApproval, true);
  assert.equal(finalEvent?.approval?.id, approval.id);
});

test('approval transport passes only the decision and bound identity, streams observed receipts and releases the run', async () => {
  const invocations = [];
  let released = 0;
  const { POST } = createTsRequire(process.cwd(), {
    '@/lib/auth': { isTrustedAppRequest: req => req.headers.has('x-fixture'), isAdminRequest: () => false },
    '@/lib/runtime-operation': { beginRuntimeRequest: async () => async () => { released++; } },
    '@/apps/api/agent-project-access-transport': { assistantRunOwner: () => 'bound', browserBinding: () => null },
    '@/apps/api/agent-approval-continuation': { resumeAssistantApproval: async input => {
      invocations.push(input);
      input.onStep?.({ id: 'run', state: 'running' });
      return { status: 200, body: { ok: true, message: 'done' } };
    } },
  })('./app/api/agent/runs/[id]/route');
  const send = trusted => POST(new Request('http://localhost/fixture', { method: 'POST',
    headers: { Accept: 'text/event-stream', ...(trusted ? { 'x-fixture': '1' } : {}) },
    body: JSON.stringify({ action: 'approve', id: 'fake', admin: true, owner: 'fake', calls: ['fake'], args: ['not an instruction'] }),
  }), { params: Promise.resolve({ id: 'approval' }) });
  assert.equal((await send(false)).status, 403);
  const response = await send(true);
  const events = (await response.text()).trim().split('\n\n').map(line => JSON.parse(line.slice(6)));
  assert.deepEqual(events.map(event => event.type), ['command_step', 'final']);
  assert.equal(events[0].commandStep.state, 'running');
  assert.equal(events[1].resumeStatus, 200);
  assert.equal(invocations.length, 1);
  const [{ onStep, signal, ...decision }] = invocations;
  assert.equal(signal.aborted, false);
  assert.deepEqual(decision, { id: 'approval', action: 'approve', owner: 'bound', local: null, admin: false });
  assert.equal(released, 1);
});

test('续跑只继续下发只读工具，写工具一次确认只换来一次执行', () => {
  // 「再看看结果」不该逼用户再补一句需求：只读工具继续给，写工具绝不再下发。
  assert.match(resume, /tools: continuationTools, tool_choice: 'auto'/);
  assert.match(resume, /续跑只允许继续调用只读工具/);
  // 模型在续跑里点名写工具时，结果里只会得到一句拒绝，而不是真的执行。
  assert.match(resume, /executeMcpTool\(/);
  assert.match(resume, /executeTabbitTool\(/);
  // 无工具收尾及补读失败恢复由 agent-resume-context-budget.test.mjs 执行行为验证。
  assert.match(resume, /retry: meta\.readOnly/);
  assert.match(resume, /MCP_TOOL_MAX_CALLS_PER_TURN/);
});

test('续跑时重新校验配置：服务被移除、停用或写入权限被改过就不执行', () => {
  assert.match(resume, /const policy = resolveToolPolicy\(pending\.name, record\.gating, mcpTools\);/);
  assert.match(resume, /if \(!policy\.allowed \|\| !meta \|\| \(!server && meta\.serverId !== 'tabbit'\) \|\| meta\.blocked \|\| \(!meta\.readOnly && meta\.serverId !== 'tabbit'\)/);
  assert.match(resume, /这一步已经不能执行了/);
});

test('拒绝路径什么都不执行，也不需要模型再跑一轮', () => {
  const rejectIndex = resume.indexOf("if (action === 'reject')");
  const executeIndex = resume.indexOf('for (const pending of record.pending)');
  assert.notEqual(rejectIndex, -1);
  assert.ok(rejectIndex < executeIndex, '拒绝必须在执行之前返回');
  assert.match(resume, /rejected: true/);
});

test('前端只能回答允许或取消，卡片说清「将要发生什么」', () => {
  assert.match(card, /resumeAgentRun/);
  assert.match(card, /允许本次/);
  assert.match(card, /拒绝/);
  assert.match(card, /RISK_LABELS\[call\.risk\]/);
  assert.match(card, /agent-approval-args/);
  // 第一版不提供「永远允许危险操作」：卡片上只该有允许本次与拒绝两个动作。
  assert.equal((card.match(/<button/g) || []).length, 2);
  assert.match(client, /body: JSON\.stringify\(\{ action \}\),/);
  assert.match(client, /export async function resumeAgentRun\(/);
});

test('消息上的待确认卡片会随结果定稿，刷新后不再重复弹按钮', () => {
  assert.match(page, /import AgentApprovalCard from '@\/components\/AgentApprovalCard';/);
  assert.match(page, /approval: data\.approval \|\| undefined,/);
  assert.match(page, /_jsx\(AgentApprovalCard, \{/);
  // Session-bound approval resolution and persistence are covered by agent-approval-session.test.mjs.
  assert.match(page, /applyApprovalOutcomeToSession/);
  assert.match(page, /import AgentApprovalResult from '@\/components\/AgentApprovalResult';/);
});

test('审批记录本身带有效期与体积上限，不会长期驻留对话内容', () => {
  // The execution deadline is owned by resume (see the behavior test in agent-hyperframes.test.mjs).
  const { APPROVAL_TTL_MS, APPROVAL_MAX_STORED_CHARS, createApproval } = createTsRequire(process.cwd())('./lib/agent/approval');
  assert.equal(APPROVAL_TTL_MS, 600_000);
  assert.throws(() => createApproval({ messages: [{ role: 'user', content: 'a'.repeat(APPROVAL_MAX_STORED_CHARS) }] }), /太长/);
  assert.match(card, /10 分钟后作废/);
});
