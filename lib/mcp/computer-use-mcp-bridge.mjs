import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const UPSTREAM_TOOL = { ax: 'AX', gui: 'GUI' };
const aliases = {
  desktop_ax_observe: { channel: 'ax', kind: 'observe' },
  desktop_ax_act: { channel: 'ax', kind: 'act' },
  desktop_gui_observe: { channel: 'gui', kind: 'observe' },
  desktop_gui_act: { channel: 'gui', kind: 'act' },
};

const command = process.argv[2];
const commandArgs = process.argv.slice(3);
if (!command || !Array.isArray(commandArgs)) {
  process.stderr.write('Computer Use MCP bridge requires an upstream executable.\n');
  process.exit(2);
}

const child = spawn(command, commandArgs, {
  shell: false,
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'inherit'],
  env: process.env,
});
const pending = new Map();
const outerToUpstream = new Map();
let nextId = 1;
let upstreamTools;
let ended = false;

function send(message) {
  if (!ended) process.stdout.write(`${JSON.stringify(message)}\n`);
}

function sendUpstream(message, outerId) {
  if (child.exitCode !== null || child.killed) {
    if (outerId !== undefined) send({ jsonrpc: '2.0', id: outerId, error: { code: -32000, message: '本机桌面控制进程已退出。' } });
    return;
  }
  if (outerId === undefined) {
    child.stdin.write(`${JSON.stringify(message)}\n`);
    return;
  }
  const upstreamId = `sanmao-${nextId++}`;
  pending.set(upstreamId, { outerId, method: message.method });
  outerToUpstream.set(String(outerId), upstreamId);
  child.stdin.write(`${JSON.stringify({ ...message, id: upstreamId })}\n`);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function aliasTool(tool, name, kind) {
  const inputSchema = clone(tool.inputSchema);
  const properties = inputSchema.properties || {};
  if (name.startsWith('desktop_ax_')) {
    const modes = kind === 'observe' ? ['apps', 'observe', 'find'] : ['act'];
    properties.mode = { ...properties.mode, enum: modes };
    if (properties.observe) {
      properties.observe = { ...properties.observe, enum: ['diff', 'tree'] };
    }
  } else {
    const branches = inputSchema.oneOf;
    if (!Array.isArray(branches) || branches.length !== 2) throw new Error('Computer Use GUI schema is not supported.');
    inputSchema.oneOf = [clone(branches[kind === 'observe' ? 0 : 1])];
  }
  const observe = kind === 'observe';
  return {
    name,
    title: observe ? 'Observe desktop' : 'Act on desktop',
    description: observe
      ? 'Read application windows and accessibility state, or inspect a screenshot. This tool sends no desktop input.'
      : 'Perform an authorized desktop action. A fresh accessibility diff or screenshot is returned; inspect it before continuing.',
    annotations: {
      title: observe ? 'Desktop observation' : 'Desktop action',
      readOnlyHint: observe,
      destructiveHint: !observe,
      openWorldHint: false,
    },
    inputSchema,
  };
}

function splitTools(tools) {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const ax = byName.get(UPSTREAM_TOOL.ax);
  const gui = byName.get(UPSTREAM_TOOL.gui);
  if (!ax || !gui) throw new Error('Computer Use did not expose both AX and GUI tools.');
  return [
    aliasTool(ax, 'desktop_ax_observe', 'observe'),
    aliasTool(ax, 'desktop_ax_act', 'act'),
    aliasTool(gui, 'desktop_gui_observe', 'observe'),
    aliasTool(gui, 'desktop_gui_act', 'act'),
  ];
}

function toolListResult(result) {
  if (!result || !Array.isArray(result.tools)) throw new Error('Computer Use returned an invalid tools/list response.');
  upstreamTools = result.tools;
  return {
    ...result,
    tools: splitTools(result.tools),
  };
}

function reflectToolError(result) {
  if (!result || result.isError === true || !Array.isArray(result.content)) return result;
  const statusLine = result.content.find((item) => item?.type === 'text' && typeof item.text === 'string')?.text?.split(/\r?\n/, 1)[0];
  if (!statusLine) return result;
  try {
    const status = JSON.parse(statusLine);
    return status && typeof status === 'object' && status.ok === false ? { ...result, isError: true } : result;
  } catch {
    return result;
  }
}

function validateCall(name, args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return '桌面操作参数必须是对象。';
  if (name === 'desktop_ax_observe') {
    if (!['apps', 'observe', 'find'].includes(args.mode)) return '只读 AX 工具仅允许 apps、observe 或 find。';
    return args.observe !== undefined && !['diff', 'tree'].includes(args.observe)
      ? 'AX 只读观察不允许返回 full 或 screenshot 图像；请使用 GUI 截图观察工具。'
      : null;
  }
  if (name === 'desktop_ax_act') {
    if (args.mode !== 'act') return 'AX 操作工具必须使用 act 模式。';
    if (args.observe !== undefined && !['diff', 'tree'].includes(args.observe)) return 'AX 操作必须返回 diff 或 tree 观察结果。';
    return null;
  }
  if (!Array.isArray(args.actions) || args.actions.length === 0) return 'GUI 操作必须包含 actions。';
  const types = args.actions.map((action) => action && typeof action === 'object' ? action.type : undefined);
  if (name === 'desktop_gui_observe') {
    return args.actions.length === 1 && ['screenshot', 'zoom'].includes(types[0])
      ? null
      : 'GUI 只读观察只允许单独调用 screenshot 或 zoom。';
  }
  return types.some((type) => type === 'screenshot' || type === 'zoom')
    ? 'GUI 操作工具不接受 screenshot 或 zoom；请使用只读观察工具。'
    : null;
}

function handleRequest(message) {
  const { id, method, params = {} } = message;
  if (method === 'initialize') {
    sendUpstream({ jsonrpc: '2.0', method, params }, id);
    return;
  }
  if (method === 'notifications/initialized') {
    sendUpstream({ jsonrpc: '2.0', method, params });
    return;
  }
  if (method === 'notifications/cancelled') {
    const upstreamId = outerToUpstream.get(String(params.requestId));
    if (upstreamId) sendUpstream({ jsonrpc: '2.0', method, params: { ...params, requestId: upstreamId } });
    return;
  }
  if (method === 'ping') {
    send({ jsonrpc: '2.0', id, result: {} });
    return;
  }
  if (method === 'tools/list') {
    sendUpstream({ jsonrpc: '2.0', method, params }, id);
    return;
  }
  if (method === 'tools/call') {
    const alias = aliases[params.name];
    if (!alias || !Array.isArray(upstreamTools)) {
      send({ jsonrpc: '2.0', id, error: { code: -32602, message: '未知的本机桌面工具。' } });
      return;
    }
    const problem = validateCall(params.name, params.arguments);
    if (problem) {
      send({ jsonrpc: '2.0', id, error: { code: -32602, message: problem } });
      return;
    }
    const originalName = UPSTREAM_TOOL[alias.channel];
    sendUpstream({ jsonrpc: '2.0', method, params: { ...params, name: originalName } }, id);
    return;
  }
  if (method === 'resources/list' || method === 'prompts/list') {
    send({ jsonrpc: '2.0', id, result: method === 'resources/list' ? { resources: [] } : { prompts: [] } });
    return;
  }
  if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32601, message: '不支持的 MCP 方法。' } });
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', (line) => {
  let message;
  try { message = JSON.parse(line); }
  catch { return; }
  if (message && typeof message === 'object' && typeof message.method === 'string') handleRequest(message);
});

const output = createInterface({ input: child.stdout, crlfDelay: Infinity });
output.on('line', (line) => {
  let message;
  try { message = JSON.parse(line); }
  catch { return; }
  if (!message || typeof message !== 'object') return;
  if (message.id !== undefined) {
    const record = pending.get(String(message.id));
    if (!record) return;
    pending.delete(String(message.id));
    outerToUpstream.delete(String(record.outerId));
    if (message.result && record.method === 'tools/list') {
      try { message.result = toolListResult(message.result); }
      catch (error) {
        send({ jsonrpc: '2.0', id: record.outerId, error: { code: -32000, message: error instanceof Error ? error.message : '桌面工具列表无效。' } });
        return;
      }
    } else if (message.result && record.method === 'tools/call') {
      message.result = reflectToolError(message.result);
    }
    send({ ...message, id: record.outerId });
    return;
  }
  send(message);
});

function failPending(message) {
  for (const { outerId } of pending.values()) send({ jsonrpc: '2.0', id: outerId, error: { code: -32000, message } });
  pending.clear();
  outerToUpstream.clear();
}

child.once('error', (error) => failPending(`本机桌面控制程序启动失败：${error.message}`));
child.once('exit', (code, signal) => {
  failPending(`本机桌面控制程序已退出（${signal || code || '未知原因'}）。`);
  if (!ended) process.exitCode = code || 1;
});
process.once('exit', () => {
  ended = true;
  try { child.kill(); } catch {}
});
