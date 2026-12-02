import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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
const AgentSendButton = createTsRequire(process.cwd())('./components/AgentSendButton').default;
const Icon = ({ name, size }) => createElement('i', { 'data-icon': name, 'data-size': size });
const renderSendButton = (busy, disabled = false) => renderToStaticMarkup(createElement(AgentSendButton, {
  busy,
  disabled,
  title: '发送',
  Icon,
  onSend() {},
  onStop() {},
}));

test('Agent composer switches between send and an accessible stop action', () => {
  assert.ok(page.includes("import AgentSendButton from '@/components/AgentSendButton'"));
  const busyMarkup = renderSendButton(true, true);
  const idleMarkup = renderSendButton(false, true);
  assert.match(busyMarkup, /role="group" aria-label="停止当前回答"/);
  assert.match(busyMarkup, /aria-label="排队发送"/);
  assert.match(busyMarkup, /aria-label="停止当前回答"/);
  assert.match(busyMarkup, /data-icon="send"/);
  assert.match(busyMarkup, /data-icon="stop"/);
  assert.match(busyMarkup, /disabled=""/);
  assert.match(idleMarkup, /aria-label="发送"/);
  assert.doesNotMatch(idleMarkup, /排队发送|停止当前回答|data-icon="stop"/);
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

test('a stopped reply remains part of the next turn and old requests cannot commit', () => {
  assert.ok(page.includes('const currentSessionMessages = pendingChatMessagesRef.current.get(sessionId) || (activeChatIdRef.current === sessionId ? messages : [])'));
  assert.ok(page.includes('...currentSessionMessages.filter((message)=>!message.pending)'));
  assert.ok(page.includes('function isCurrentAgentRequest(sessionId, requestId)'));
  assert.ok(page.includes('if (!isCurrentRequest()) return;'));
  assert.ok(page.includes('return queueSessionMutation(chatSaveQueuesRef.current, id, save)'));
  assert.ok(page.includes('agentRequest.partialText = nextContent'));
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
