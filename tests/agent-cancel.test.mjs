import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { buildMcpExecutorModule } from './tools-build.mjs';
import { createTsRequire } from './ts-require.mjs';

const root = new URL('..', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
const [page, history, nativeSearch, webSearch, styles] = await Promise.all([
  read('app/page.tsx'),
  read('lib/client-history.ts'),
  read('lib/native-web-search.ts'),
  read('lib/web-search.ts'),
  read('app/globals.css'),
]);
const { executeMcpTool } = await buildMcpExecutorModule();
const { readAgentHttpInput } = createTsRequire(process.cwd())('./apps/api/agent-http-contract');
const { normalizeChatSession } = createTsRequire(process.cwd())('./lib/conversation/session-normalization');
const { readAgentEventStream } = createTsRequire(process.cwd())('./lib/agent-client');
const { selectRelevantConversationMessages } = createTsRequire(process.cwd())('./lib/agent-memory');

test('Agent composer keeps stop styling and binds both independent actions', () => {
  assert.ok(page.includes("import AgentSendButton from '@/components/AgentSendButton'"));
  assert.match(page, /onSend: \(\)=>void sendAgent\(\)/);
  assert.match(page, /onStop: \(\)=>void stopAgent\(\)/);
  assert.ok(styles.includes('.send-button.stop-button{'));
});

test('stopping preserves partial text, marks the assistant message, and clears busy state', () => {
  assert.ok(page.includes('const agentRequestsRef = useRef(new Map())'));
  assert.ok(page.includes("kind: 'retry'"));
  assert.ok(page.includes('retryVersionId'));
  assert.ok(page.includes("request.controller.abort(new Error('AGENT_CANCELLED'))"));
  assert.ok(page.includes("content: request.partialText?.trim() || '本轮回答已停止。'"));
  assert.ok(page.includes('interrupted: true'));
  assert.ok(page.includes('setChatBusy(sessionId, false)'));
  assert.ok(page.includes("message.role === 'assistant' && message.interrupted"));
  assert.ok(page.includes('className: "message-interrupted-badge"'));
  assert.ok(history.includes('interrupted?: boolean'));
});

test('a stopped stream keeps its partial reply in the next turn and ignores a late final frame', async () => {
  const controller = new AbortController();
  const partial = '已经核对第一项。';
  const frame = (payload) => 'data: ' + JSON.stringify(payload) + '\n\n';
  const response = new Response(frame({ type: 'delta', text: partial }) + frame({ type: 'final', message: '迟到的答复' }));
  const observed = [];
  await assert.rejects(readAgentEventStream(response, {
    signal: controller.signal,
    onEvent(event) {
      observed.push(event);
      if (event.type === 'delta') controller.abort(new Error('AGENT_CANCELLED'));
    },
  }), /AGENT_CANCELLED/);
  assert.deepEqual(observed, [{ type: 'delta', text: partial }]);
  const next = { id: 'next', role: 'user', content: '继续刚才的核对' };
  const session = normalizeChatSession({
    id: 'stopped', title: '核对', createdAt: 1, updatedAt: 2,
    messages: [{ id: 'stopped-reply', role: 'assistant', content: observed[0].text, interrupted: true }],
  }, 'project-1');
  const context = selectRelevantConversationMessages([...session.messages, next], next.content);
  assert.deepEqual(context.map((message) => message.content), [partial, next.content]);
  assert.equal(context[0].interrupted, true);
});

test('each conversation owns an independent request and only the active one is stoppable', () => {
  assert.ok(page.includes('const activeAgentBusy = activeChatId ? busyChatIds.includes(activeChatId) : false'));
  assert.ok(page.includes("const sessionId = sessionIdOverride || activeChatId || uid('chat')"));
  assert.ok(page.includes('agentRequestsRef.current.set(sessionId, agentRequest)'));
  assert.ok(page.includes('const sessionId = activeChatIdRef.current;'));
  assert.ok(page.includes('agentRequestsRef.current.get(sessionId)'));
});

test('HTTP transport preserves the request abort signal for application cancellation', async () => {
  const controller = new AbortController();
  const request = new Request('http://localhost/api/agent', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }), signal: controller.signal });
  const input = await readAgentHttpInput(request);
  assert.equal(input.body.messages[0].content, 'hello');
  assert.equal(input.signal, request.signal);
  controller.abort(new Error('AGENT_CANCELLED'));
  assert.equal(input.signal.aborted, true);
});

test('server cancellation reaches search and subprocess transports', () => {
  assert.ok(nativeSearch.includes('signal: combineSignals(signal, 180000)'));
  assert.ok(webSearch.includes("execFileAsync('powershell.exe'"));
  assert.ok(webSearch.includes('signal,'));
});

test('shared MCP execution propagates cancellation without returning a synthetic success', async () => {
  const controller = new AbortController();
  const pending = executeMcpTool({
    callId: 'cancelled-mcp',
    server: { id: 'test', name: 'Test', url: 'http://test', enabled: true, allowWrite: false },
    meta: { serverId: 'test', serverName: 'Test', toolName: 'search', readOnly: true, blocked: false },
    args: { q: 'x' },
    signal: controller.signal,
    timeoutMs: 10_000,
    decision: 'call',
    retry: true,
    dependencies: {
      call: async (_server, _name, _args, options) => new Promise((_resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(options.signal.reason || new Error('aborted')), { once: true });
      }),
    },
  });
  controller.abort(new Error('AGENT_CANCELLED'));
  await assert.rejects(pending, /AGENT_CANCELLED|aborted/);
});

test('cancelled searches do not enter provider fallback or cache a partial response', () => {
  assert.match(nativeSearch, /catch \(error\) \{\r?\n\s+throwIfAborted\(signal\);/);
  assert.ok(webSearch.includes('const attempts = await Promise.all(queries.map((variant) => searchWithFallback(variant, plan, apiConfigs, signal)))'));
  assert.ok(webSearch.includes('enrichResult(result, signal)'));
  assert.match(nativeSearch, /throwIfAborted\(signal\)/);
});

test('a running reply shows motion and a live clock so a long wait never looks frozen', () => {
  const normalized = page.replace(/\r\n/g, '\n');
  assert.ok(normalized.includes('const pendingSince = Date.now();'));
  assert.ok(normalized.includes('assistantRun: { runId: progressRunId, pendingSince,'));
  assert.match(normalized, /\n\s+pendingSince,\n\s+activity:/);
  assert.ok(normalized.includes('message.pendingSince ?'));
  assert.ok(normalized.includes("if (!generateBusy && !activeAgentBusy && section !== 'logs') return;"));
  assert.ok(normalized.includes('        generateBusy,\n        activeAgentBusy,\n        section\n    ]);'));
  assert.ok(styles.includes('.message-pending{display:flex'));
  assert.ok(styles.includes('.message-pending>.mini-loader{'));
  assert.ok(styles.includes('.message-pending-clock{'));
});

test('restored pending messages are converted to interrupted history', () => {
  const result = normalizeChatSession({
    id: 'restored-session',
    title: 'Restored',
    createdAt: 1,
    updatedAt: 1,
    messages: [{
      id: 'pending-message',
      role: 'assistant',
      content: '  ',
      pending: true,
      activity: 'working',
      pendingSince: 2,
    }],
  }, 'project-1');
  const [message] = result.messages;
  assert.equal(message.interrupted, true);
  assert.equal(message.content, '本轮回答在页面刷新或重启后中断。');
  assert.equal('pending' in message, false);
  assert.equal('activity' in message, false);
  assert.equal('pendingSince' in message, false);
});
