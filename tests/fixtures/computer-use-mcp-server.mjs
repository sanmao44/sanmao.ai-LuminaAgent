import { createInterface } from 'node:readline';

const AX = {
  name: 'AX',
  inputSchema: { type: 'object', properties: {
    mode: { type: 'string', enum: ['apps', 'observe', 'find', 'act'] },
    observe: { type: 'string', enum: ['diff', 'tree', 'full'] },
  } },
};
const GUI = {
  name: 'GUI',
  inputSchema: { oneOf: [
    { type: 'object', properties: { actions: { type: 'array', items: { type: 'object', properties: { type: { enum: ['screenshot', 'zoom'] } } } } } },
    { type: 'object', properties: { actions: { type: 'array', items: { type: 'object', properties: { type: { enum: ['click', 'type'] } } } } } },
  ] },
};
let cancelledCall = null;
function reply(id, result) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n'); }
function error(id, code, message) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) + '\n'); }
function handle(message) {
  if (message.method === 'initialize') return reply(message.id, { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fixture-hcu', version: '1' } });
  if (message.method === 'notifications/initialized') return;
  if (message.method === 'tools/list') return reply(message.id, { tools: [AX, GUI] });
  if (message.method === 'notifications/cancelled') {
    if (cancelledCall && message.params.requestId === cancelledCall) error(cancelledCall, -32800, 'cancelled');
    return;
  }
  if (message.method === 'tools/call') {
    if (message.params.arguments?.marker === 'cancel') { cancelledCall = message.id; return; }
    if (message.params.arguments?.marker === 'fail') return reply(message.id, { content: [{ type: 'text', text: JSON.stringify({ ok: false, code: 'STALE_REF', hint: 'refresh observation' }) + '\nThe requested action did not run.' }] });
    return reply(message.id, { content: [{ type: 'text', text: JSON.stringify({ name: message.params.name, args: message.params.arguments }) }] });
  }
  if (message.id !== undefined) error(message.id, -32601, 'unknown method');
}
createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', (line) => {
  try { handle(JSON.parse(line)); } catch {}
});
