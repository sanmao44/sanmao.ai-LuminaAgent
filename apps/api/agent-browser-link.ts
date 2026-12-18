import { createHash, randomUUID } from 'node:crypto';
import type { AgentAssistantCheckpointInput, AgentJsonOutput } from './agent-application-contract';
import type { AgentApplicationInfrastructure } from './agent-composition';
import { assessToolApproval, createApproval, describePendingCall, normalizeMcpApprovalPolicy, toolApprovalPolicy, type PendingToolCall } from '@/lib/agent/approval';
import { standaloneBrowserUrl } from '@/lib/agent-web';
import { tabbitBrowserTool } from '@/lib/tools/tabbit';
import { resolveToolPolicy } from '@/lib/tools/policy';
import { executeMcpTool, executeTabbitTool } from '@/packages/tool-runtime/mcp-executor';
import { ToolRuntime } from '@/packages/tool-runtime/runtime';
import type { McpServerConfig } from '@/packages/contracts/mcp';
import type { RuntimeObserver } from '@/packages/contracts/observability';
import type { ToolDefinition, ToolGatingContext } from '@/packages/contracts/tool';

const gating: ToolGatingContext = { fileGeneration: false, deliveryRequest: false, skillsEnabled: false, imageAllowed: false, mcpAdmin: false, canvas: false };
const noBrowser = '没有可用的浏览器连接，本轮未打开链接。请连接 Tabbit，或在 MCP 设置中启用并连接「浏览器控制」后重试。';
const denied = '浏览器权限不允许这一步，本轮未打开链接。';
const changed = '浏览器连接或权限已变更，本轮未打开链接。请重新发送链接。';
const unconfirmed = '未能确认链接已打开。请先核对浏览器标签页；本轮没有自动重试。';
const failure = (message: string) => ({ body: { ok: false, message, deliverable: 'TEXT' }, publicError: message });
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function pageReceipt(url: string, value: unknown, status: unknown) {
  if (typeof status === 'number' && status >= 400 && status <= 599) {
    return { ok: false, message: `页面返回 HTTP ${status}，未能确认可查看内容。请在浏览器检查页面和访问权限。` };
  }
  if (typeof value !== 'string') return { ok: false, message: unconfirmed };
  try {
    const pageUrl = new URL(value);
    if (!/^https?:$/.test(pageUrl.protocol)) return { ok: false, message: unconfirmed };
    if (pageUrl.href !== new URL(url).href) {
      return { ok: false, message: '浏览器已导航，但最终地址与原链接不同，未确认进入目标页。请在新打开的页面核对。' };
    }
    return { ok: true, message: `已打开 ${new URL(url).hostname}，本轮仅打开链接，没有登录、填写或提交。` };
  } catch { return { ok: false, message: unconfirmed }; }
}

type BrowserLinkMcp = Pick<AgentApplicationInfrastructure['mcp'], 'callMcpTool' | 'guardMcpServerCall' | 'listMcpServers' | 'loadMcpToolRuntime' | 'MCP_CALL_TIMEOUT_MS' | 'recordMcpCall'>;

/** A single, application-selected navigation. Never sends the page, diagnostics or full URL to a model. */
export async function runAgentBrowserLink(input: {
  assistantRunId?: string;
  url: string;
  enabled: boolean;
  approved?: PendingToolCall;
  mcp: BrowserLinkMcp;
  browser: AgentApplicationInfrastructure['browser'];
  signal: AbortSignal;
  readApprovalPolicy?: () => Promise<unknown>;
  observer?: RuntimeObserver;
  onProgress?: () => void;
  checkpoint?: (completed: boolean, metadata: AgentAssistantCheckpointInput) => Promise<void>;
}): Promise<Pick<AgentJsonOutput, 'body' | 'publicError'>> {
  const { url, mcp, browser, signal, approved } = input;
  if (!input.enabled) return { body: { ok: true, message: '联网已关闭，本轮没有打开链接。开启联网后可重新发送。', deliverable: 'TEXT', webSearchDecision: { mode: 'off', status: 'disabled' } } };
  if (standaloneBrowserUrl(url) !== url || (approved && approved.browserLink?.url !== url)) return failure(changed);
  signal.throwIfAborted();
  let definition: ToolDefinition | undefined;
  let server: McpServerConfig | undefined;
  const playwrightServers = () => mcp.listMcpServers().filter((candidate) => candidate.enabled && candidate.catalogId === 'playwright' && candidate.transport === 'stdio');
  if ((!approved || approved.toolId === tabbitBrowserTool.id) && browser.isTabbitCliAvailable()) {
    const diagnostic = await browser.runTabbitBrowserAction({ action: 'diagnose' }, { signal: AbortSignal.any([signal, AbortSignal.timeout(4_000)]) }).catch(() => undefined);
    signal.throwIfAborted();
    const details = object(diagnostic?.response);
    if (diagnostic?.ok && details?.ok === true && object(details.connection)?.browser === 'connected') definition = tabbitBrowserTool;
  }
  if (!definition && (!approved || approved.toolId !== tabbitBrowserTool.id)) {
    const selected = playwrightServers().find((candidate) => !approved || candidate.id === approved.serverId);
    if (selected && (!approved || approved.browserLink?.serverConfigDigest === digest(JSON.stringify(selected)))) {
      const runtime = await mcp.loadMcpToolRuntime({ servers: [selected], signal, ...(approved ? { cache: false } : {}) }).catch(() => undefined);
      signal.throwIfAborted();
      const tools = runtime?.tools.filter((tool) => tool.source === 'mcp' && tool.mcp?.serverId === selected.id) || [];
      definition = tools.find((tool) => tool.mcp?.toolName === 'browser_tabs' && object(tool.schema.properties)?.url);
      if (definition) server = selected;
    }
  }
  const meta = definition?.mcp;
  if (!definition || !meta) return failure(approved ? changed : noBrowser);
  if (approved && (approved.toolId !== definition.id || approved.name !== definition.name || approved.serverId !== meta.serverId || approved.toolName !== meta.toolName)) return failure(changed);

  const callId = approved?.callId || randomUUID();
  const usesTabbit = definition.id === tabbitBrowserTool.id;
  const args = usesTabbit
    ? { action: 'nodejs', task: `SANMAO Open ${callId}`, requestId: callId, readOnly: false,
      code: `const response = await page.goto(${JSON.stringify(url)}, { waitUntil: 'domcontentloaded', timeout: 25000 });\nreturn { pageUrl: page.url(), status: response?.status() };` }
    : { action: 'new', url };
  const configDigest = server && digest(JSON.stringify(server));
  const checkpoint = { toolCallId: callId, toolName: definition.name, idempotencyKey: callId, inputDigest: digest(url), replay: 'unsafe' as const };
  let result = { ok: false, message: denied };
  let pending: PendingToolCall | undefined;
  let approvalPolicy = normalizeMcpApprovalPolicy(undefined);
  const audit = (decision: 'call' | 'approval' | 'policy' | 'block', ok: boolean, durationMs: number) => mcp.recordMcpCall({
    serverId: meta.serverId, serverName: meta.serverName, tool: meta.toolName, risk: 'external_side_effect',
    allowed: decision === 'call' || decision === 'approval', decision, ok, durationMs,
    summary: ok ? '已核对浏览器导航结果' : '未核对到成功导航',
  });
  const toolRuntime = new ToolRuntime({
    context: gating, extraTools: [definition], resolvePolicy: resolveToolPolicy, observer: input.observer,
    onPolicyDenied: () => { audit('policy', false, 0); },
    authorize: async ({ policy, args }) => {
      await input.checkpoint?.(false, { ...checkpoint, phase: 'before_tool', outcome: 'not_started' });
      signal.throwIfAborted();
      if (server && !playwrightServers().some((candidate) => candidate.id === server?.id && digest(JSON.stringify(candidate)) === configDigest)) {
        result = { ok: false, message: changed };
        return { deny: changed };
      }
      const remembered = toolApprovalPolicy(definition.id);
      if (remembered === 'block') { audit('block', false, 0); return { deny: denied }; }
      if (approved) return 'allow';
      approvalPolicy = normalizeMcpApprovalPolicy(await input.readApprovalPolicy?.());
      const assessment = assessToolApproval({ definition: policy.tool, args, policy: approvalPolicy, toolPolicy: remembered });
      if (assessment.blocked) { audit('block', false, 0); return { deny: denied }; }
      if (!assessment.required) return 'allow';
      pending = { callId, name: definition.name, toolId: definition.id, serverId: meta.serverId, serverName: meta.serverName,
        toolName: meta.toolName, readOnly: false, risk: assessment.risk, reason: '仅在浏览器打开所发链接，不登录或操作页面。',
        args: {}, browserLink: { url, ...(configDigest ? { serverConfigDigest: configDigest } : {}) } };
      return 'defer';
    },
    execute: async ({ args }) => {
      signal.throwIfAborted();
      input.onProgress?.();
      const started = Date.now();
      let decision: 'approval' | 'call' | 'policy' = approved ? 'approval' : 'call';
      result = { ok: false, message: unconfirmed };
      if (usesTabbit) {
        await executeTabbitTool({ callId, args, signal, decision, run: async (args, options) => {
          const response = await browser.runTabbitBrowserAction(args, options);
          if (response.status === 'queued' || response.status === 'running') {
            result = { ok: false, message: '浏览器任务仍在排队或运行，尚未确认已打开。请先核对浏览器，不用重复发送。' };
          } else if (response.ok && response.status === 'succeeded') {
            const value = object(object(object(response.response)?.result)?.value);
            result = pageReceipt(url, value?.pageUrl, value?.status);
          }
          return { ok: result.ok };
        } });
      } else if (server) {
        const receipt = await executeMcpTool({ callId, server, meta, args, signal, decision, retry: false, timeoutMs: mcp.MCP_CALL_TIMEOUT_MS,
          dependencies: { call: mcp.callMcpTool, guard: (server, meta, args) => mcp.guardMcpServerCall(server, meta.toolName, args, { roots: [] }) } });
        if (!receipt.guarded) {
          decision = 'policy';
          result = { ok: false, message: denied };
        } else if (receipt.ok) {
          // Inspect only Playwright's browser metadata, not the snapshot or title.
          const metadata = /^### Page\r?\n(- Page URL: [^\r\n]+(?:\r?\n- [^\r\n]+)*)/m.exec(receipt.text)?.[1] || '';
          const pageUrl = /^- Page URL: ([^\r\n]+)$/m.exec(metadata)?.[1]?.trim();
          const status = /^- HTTP status: (\d{3})\b/m.exec(metadata)?.[1];
          if (!/^- Page status: crashed\b/m.test(metadata)) result = pageReceipt(url, pageUrl, status ? Number(status) : undefined);
        }
      }
      signal.throwIfAborted();
      audit(decision, result.ok, Date.now() - started);
      await input.checkpoint?.(result.ok, { ...checkpoint, phase: 'after_tool', outcome: result.ok ? 'completed' : 'unknown', outputDigest: digest(result.message) });
      return { results: [{ role: 'tool', tool_call_id: callId, content: JSON.stringify({ ok: result.ok, ...(result.ok ? {} : { error: result.message }) }) }] };
    },
  });
  await toolRuntime.execute({ id: callId, function: { name: definition.name, arguments: JSON.stringify(args) } });
  signal.throwIfAborted();
  if (pending) {
    const message = `请确认在浏览器打开 ${new URL(url).hostname}。确认前不会访问目标页。`;
    try {
      const record = createApproval({ assistantRunId: input.assistantRunId, model: '', provider: '', messages: [], assistant: { content: null, tool_calls: [] }, executed: [], pending: [pending], gating });
      return { body: { ok: true, message, deliverable: 'TEXT', needsApproval: true,
        approval: { id: record.id, expiresAt: record.expiresAt, message, policy: approvalPolicy, calls: [describePendingCall(pending)] } } };
    } catch { return failure('未能保存浏览器确认，链接没有打开。请重新发送。'); }
  }
  return {
    body: { ...result, deliverable: 'TEXT', mcpTools: [{ server: meta.serverName, name: meta.toolName, readOnly: false, ok: result.ok }] },
    ...(!result.ok ? { publicError: result.message } : {}),
  };
}
