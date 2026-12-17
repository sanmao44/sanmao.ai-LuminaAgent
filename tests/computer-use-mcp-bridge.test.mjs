import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const bridge = fileURLToPath(new URL('../lib/mcp/computer-use-mcp-bridge.mjs', import.meta.url));
const fixture = fileURLToPath(new URL('./fixtures/computer-use-mcp-server.mjs', import.meta.url));

function startBridge() {
  const child = spawn(process.execPath, [bridge, process.execPath, fixture], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let nextId = 1;
  const waiting = new Map();
  const buffered = new Map();
  const output = createInterface({ input: child.stdout, crlfDelay: Infinity });
  output.on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.id === undefined) return;
    const waiter = waiting.get(String(message.id));
    if (waiter) { waiting.delete(String(message.id)); waiter.resolve(message); }
    else buffered.set(String(message.id), message);
  });
  child.once('exit', (code) => {
    for (const waiter of waiting.values()) waiter.reject(new Error('bridge exited: ' + code));
    waiting.clear();
  });
  function send(message) { child.stdin.write(JSON.stringify(message) + '\n'); }
  function request(method, params = {}) {
    const id = nextId++;
    const ready = buffered.get(String(id));
    if (ready) { buffered.delete(String(id)); return Promise.resolve(ready); }
    return new Promise((resolve, reject) => {
      waiting.set(String(id), { resolve, reject });
      send({ jsonrpc: '2.0', id, method, params });
    });
  }
  return { child, send, request, nextId: () => nextId };
}

test('Computer Use bridge initializes, splits tools by effect, blocks hidden screenshots, forwards calls and cancellation', async () => {
  const bridgeProcess = startBridge();
  const { child, send, request } = bridgeProcess;
  try {
    const initialized = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    assert.equal(initialized.result.serverInfo.name, 'fixture-hcu');
    send({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });

    const listed = await request('tools/list');
    assert.deepEqual(listed.result.tools.map((tool) => tool.name), [
      'desktop_ax_observe', 'desktop_ax_act', 'desktop_gui_observe', 'desktop_gui_act',
    ]);
    assert.deepEqual(listed.result.tools[0].inputSchema.properties.mode.enum, ['apps', 'observe', 'find']);
    assert.deepEqual(listed.result.tools[0].inputSchema.properties.observe.enum, ['diff', 'tree']);
    assert.equal(listed.result.tools[0].annotations.readOnlyHint, true);
    assert.equal(listed.result.tools[1].annotations.readOnlyHint, false);
    assert.equal(listed.result.tools[2].inputSchema.oneOf.length, 1);
    assert.equal(listed.result.tools[3].inputSchema.oneOf.length, 1);

    const invalidMode = await request('tools/call', { name: 'desktop_ax_observe', arguments: { mode: 'act' } });
    assert.equal(invalidMode.error.code, -32602);
    const hiddenScreenshot = await request('tools/call', { name: 'desktop_ax_observe', arguments: { mode: 'observe', observe: 'full' } });
    assert.equal(hiddenScreenshot.error.code, -32602);
    const invalidGuiObservation = await request('tools/call', { name: 'desktop_gui_observe', arguments: { actions: [{ type: 'click' }] } });
    assert.equal(invalidGuiObservation.error.code, -32602);

    const ax = await request('tools/call', { name: 'desktop_ax_observe', arguments: { mode: 'apps' } });
    assert.deepEqual(JSON.parse(ax.result.content[0].text), { name: 'AX', args: { mode: 'apps' } });
    const screenshot = await request('tools/call', { name: 'desktop_gui_observe', arguments: { actions: [{ type: 'screenshot' }] } });
    assert.deepEqual(JSON.parse(screenshot.result.content[0].text), { name: 'GUI', args: { actions: [{ type: 'screenshot' }] } });
    const action = await request('tools/call', { name: 'desktop_gui_act', arguments: { actions: [{ type: 'click', ref: 'e4' }] } });
    assert.deepEqual(JSON.parse(action.result.content[0].text), { name: 'GUI', args: { actions: [{ type: 'click', ref: 'e4' }] } });

    const failedAction = await request('tools/call', { name: 'desktop_gui_act', arguments: { actions: [{ type: 'click' }], marker: 'fail' } });
    assert.equal(failedAction.result.isError, true, 'HCU failure status must not be hidden by a successful JSON-RPC response');

    const pendingId = bridgeProcess.nextId();
    const pending = request('tools/call', { name: 'desktop_gui_act', arguments: { actions: [{ type: 'click' }], marker: 'cancel' } });
    await new Promise((resolve) => setTimeout(resolve, 30));
    send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: pendingId, reason: 'test cancellation' } });
    const cancelled = await pending;
    assert.equal(cancelled.id, pendingId);
    assert.equal(cancelled.error.code, -32800);
  } finally {
    child.kill();
    await once(child, 'close').catch(() => undefined);
  }
});
